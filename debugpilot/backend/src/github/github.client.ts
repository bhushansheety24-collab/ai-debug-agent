import { Injectable, Logger } from '@nestjs/common';
import { GitHubCredentials } from './github-credentials.js';
import {
  gitHubUrl,
  parseGitHubUrl,
  type GitHubRepositoryRef,
} from './github-url.js';

const API_URL = 'https://api.github.com';
const TIMEOUT_MS = 10_000;

const VISIBILITIES = {
  public: 'PUBLIC',
  private: 'PRIVATE',
  internal: 'INTERNAL',
} as const;

export interface GitHubRepository extends GitHubRepositoryRef {
  githubId: number;
  /** Canonical HTTPS URL, which differs from the request after a rename. */
  url: string;
  defaultBranch: string;
  visibility: (typeof VISIBILITIES)[keyof typeof VISIBILITIES];
}

export type GitHubErrorReason =
  /** Missing, or private and not visible with the current credentials. */
  'NOT_FOUND' | 'ACCESS_DENIED' | 'RATE_LIMITED' | 'UNAVAILABLE';

/** The message is safe to show to API clients. */
export class GitHubError extends Error {
  constructor(
    readonly reason: GitHubErrorReason,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class GitHubClient {
  private readonly logger = new Logger(GitHubClient.name);

  constructor(private readonly credentials: GitHubCredentials) {}

  async getRepository(ref: GitHubRepositoryRef): Promise<GitHubRepository> {
    const response = await this.get(ref, '', 'application/vnd.github+json');
    const label = `${ref.owner}/${ref.name}`;
    if (response.status === 404) {
      throw new GitHubError(
        'NOT_FOUND',
        `GitHub repository ${label} does not exist or is private`,
      );
    }
    this.assertOk(response, label);

    const body = (await response.json().catch(() => null)) as {
      id?: unknown;
      name?: unknown;
      owner?: { login?: unknown };
      default_branch?: unknown;
      private?: unknown;
      visibility?: unknown;
      disabled?: unknown;
    } | null;
    const canonical = parseGitHubUrl(
      `https://github.com/${String(body?.owner?.login)}/${String(body?.name)}`,
    );
    if (
      !body ||
      !canonical ||
      !Number.isSafeInteger(body.id) ||
      typeof body.default_branch !== 'string' ||
      typeof body.private !== 'boolean'
    ) {
      throw new GitHubError(
        'UNAVAILABLE',
        'GitHub returned an unexpected response',
      );
    }
    if (body.disabled === true) {
      throw new GitHubError(
        'ACCESS_DENIED',
        `GitHub has disabled the repository ${label}`,
      );
    }
    // Without a recognised `visibility`, fall back to the older flag.
    const visibility =
      VISIBILITIES[body.visibility as keyof typeof VISIBILITIES] ??
      (body.private ? 'PRIVATE' : 'PUBLIC');
    return {
      ...canonical,
      githubId: body.id as number,
      url: gitHubUrl(canonical),
      defaultBranch: body.default_branch,
      visibility,
    };
  }

  /** Returns the SHA of the latest commit of a branch. */
  async latestCommit(
    ref: GitHubRepositoryRef,
    branch: string,
  ): Promise<string> {
    const body = await this.api(
      ref,
      'GET',
      `/git/ref/heads/${encodePath(branch)}`,
    );
    const sha = (body as { object?: { sha?: unknown } } | null)?.object?.sha;
    if (typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha)) return sha;
    throw new GitHubError(
      'NOT_FOUND',
      `Branch ${branch} was not found in ${ref.owner}/${ref.name}`,
    );
  }

  /**
   * Calls the JSON API of a repository. Returns null for the statuses in
   * `expected`, and throws a GitHubError for all others that are not a success.
   */
  async api(
    ref: GitHubRepositoryRef,
    method: 'GET' | 'POST',
    path: string,
    body?: object,
    expected: number[] = [404],
  ): Promise<unknown> {
    const response = await this.request(ref, path, {
      accept: 'application/vnd.github+json',
      method,
      body,
    });
    if (expected.includes(response.status)) return null;
    this.assertOk(response, `${ref.owner}/${ref.name}`);
    return response.json().catch(() => {
      throw new GitHubError(
        'UNAVAILABLE',
        'GitHub returned an unexpected response',
      );
    });
  }

  /** Expands an abbreviated commit SHA. */
  async resolveCommitSha(
    ref: GitHubRepositoryRef,
    abbreviatedSha: string,
  ): Promise<string> {
    const response = await this.get(
      ref,
      `/commits/${encodeURIComponent(abbreviatedSha)}`,
      'application/vnd.github.sha',
    );
    const label = `${ref.owner}/${ref.name}`;
    // 409: empty repository. 422: no such commit, or an ambiguous prefix.
    if (![404, 409, 422].includes(response.status)) {
      this.assertOk(response, label);
      const sha = (await response.text()).trim();
      // GitHub also accepts branch and tag names here, so a branch called
      // "abc123" would otherwise silently select a different commit.
      if (/^[0-9a-f]{40}$/.test(sha) && sha.startsWith(abbreviatedSha)) {
        return sha;
      }
    }
    throw new GitHubError(
      'NOT_FOUND',
      `Commit ${abbreviatedSha} was not found in ${label}, or the abbreviation is ambiguous`,
    );
  }

  private get(
    ref: GitHubRepositoryRef,
    path: string,
    accept: string,
  ): Promise<Response> {
    return this.request(ref, path, { accept, method: 'GET' });
  }

  private async request(
    ref: GitHubRepositoryRef,
    path: string,
    {
      accept,
      method,
      body,
    }: { accept: string; method: 'GET' | 'POST'; body?: object },
  ): Promise<Response> {
    const token = await this.credentials.getToken(ref);
    try {
      return await fetch(`${API_URL}/repos/${ref.owner}/${ref.name}${path}`, {
        method,
        body: body && JSON.stringify(body),
        headers: {
          Accept: accept,
          'User-Agent': 'debugpilot',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const { cause, message } = error as Error;
      this.logger.warn(
        `GitHub request failed: ${cause instanceof Error ? cause.message : message}`,
      );
      throw new GitHubError('UNAVAILABLE', 'GitHub could not be reached');
    }
  }

  private assertOk(response: Response, label: string): void {
    const { status, headers } = response;
    if (response.ok) return;
    if (
      status === 429 ||
      (status === 403 &&
        (headers.get('x-ratelimit-remaining') === '0' ||
          headers.has('retry-after')))
    ) {
      throw new GitHubError(
        'RATE_LIMITED',
        'GitHub API rate limit reached; try again later',
      );
    }
    if (status === 401) {
      // A server misconfiguration, so clients only learn that it is down.
      this.logger.error('GitHub rejected GITHUB_TOKEN');
      throw new GitHubError('UNAVAILABLE', 'GitHub could not be reached');
    }
    if (status === 403 || status === 451) {
      throw new GitHubError(
        'ACCESS_DENIED',
        `GitHub denies access to repository ${label}`,
      );
    }
    if (status === 404) {
      throw new GitHubError(
        'NOT_FOUND',
        `GitHub did not find that in ${label}, or the token may not access it`,
      );
    }
    this.logger.warn(`GitHub responded with status ${status}`);
    throw new GitHubError('UNAVAILABLE', 'GitHub could not be reached');
  }
}

/** Encodes a path of a file or a branch, keeping its slashes. */
export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}
