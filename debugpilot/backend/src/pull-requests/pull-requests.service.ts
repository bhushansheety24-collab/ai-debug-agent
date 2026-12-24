import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { applyEdits } from '../ai/agents/fix/patch.js';
import type { FixProposal } from '../ai/agents/fix/fix.schema.js';
import { GitHubCredentials } from '../github/github-credentials.js';
import { throwAsHttp } from '../github/github-http-error.js';
import {
  parseGitHubUrl,
  type GitHubRepositoryRef,
} from '../github/github-url.js';
import {
  encodePath,
  GitHubClient,
  GitHubError,
} from '../github/github.client.js';
import type { DatabaseClient } from '../prisma/db.js';
import { isUniqueViolation } from '../prisma/is-unique-violation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ReviewsService,
  type ReviewResponse,
} from '../reviews/reviews.service.js';
import { pullRequestBody, pullRequestTitle } from './pull-request-body.js';

type PullRequestModel = DatabaseClient['orm']['public']['PullRequest'];
export type PullRequest = NonNullable<
  Awaited<ReturnType<PullRequestModel['first']>>
>;

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

/**
 * Opens pull requests for approved fixes. Only adds a commit, a branch of its own
 * and a pull request: it never changes an existing branch and never merges.
 */
@Injectable()
export class PullRequestsService {
  private readonly logger = new Logger(PullRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reviews: ReviewsService,
    private readonly github: GitHubClient,
    private readonly credentials: GitHubCredentials,
  ) {}

  /** Returns the pull requests of a job, the latest first. */
  async findAll(debugJobId: string): Promise<PullRequest[]> {
    // Also responds 404 for an unknown job.
    await this.reviews.find(debugJobId);
    return this.prisma.db.orm.public.PullRequest.where({ debugJobId })
      .orderBy((pullRequest) => pullRequest.id.desc())
      .all();
  }

  /**
   * Opens a pull request with the approved fix. If there is one already, also
   * from an attempt that failed half-way, that one is returned.
   */
  async create(
    debugJobId: string,
  ): Promise<{ pullRequest: PullRequest; created: boolean }> {
    const review = await this.approvedReview(debugJobId);
    const { fixId } = review;
    const existing = await this.stored(debugJobId, fixId);
    if (existing) return { pullRequest: existing, created: false };

    const ref = await this.repositoryOf(debugJobId);
    if (!(await this.credentials.getToken(ref))) {
      throw new ServiceUnavailableException(
        'GITHUB_TOKEN is not configured on the server',
      );
    }
    const branch = `debugpilot/fix-${fixId.slice(0, 12)}`;
    const { number, url } = await this.publish(ref, branch, review).catch(
      throwAsHttp,
    );
    this.logger.log(`Job ${debugJobId}: opened ${url}`);

    const { PullRequest, DebugJob } = this.prisma.db.orm.public;
    await DebugJob.where({ id: debugJobId, status: 'COMPLETED' }).updateFirst({
      status: 'PR_CREATED',
    });
    try {
      const pullRequest = await PullRequest.create({
        debugJobId,
        fixId,
        number,
        url,
        branch,
      });
      return { pullRequest, created: true };
    } catch (error) {
      // A simultaneous request found the same pull request on GitHub.
      const stored =
        isUniqueViolation(error) && (await this.stored(debugJobId, fixId));
      if (!stored) throw error;
      return { pullRequest: stored, created: false };
    }
  }

  private stored(debugJobId: string, fixId: string) {
    return this.prisma.db.orm.public.PullRequest.where({
      debugJobId,
      fixId,
    }).first();
  }

  private async approvedReview(debugJobId: string) {
    const review = await this.reviews.find(debugJobId);
    const { reviewStatus, fixId, commitSha, fix } = review;
    if (reviewStatus !== 'APPROVED' || !fixId || !commitSha || !fix) {
      throw new ConflictException('The current fix has not been approved');
    }
    return { ...review, fixId, commitSha, fix };
  }

  private async repositoryOf(debugJobId: string): Promise<GitHubRepositoryRef> {
    const { DebugJob, Repository } = this.prisma.db.orm.public;
    const job = await DebugJob.where({ id: debugJobId }).first();
    const repository =
      job && (await Repository.where({ id: job.repositoryId }).first());
    const ref = repository && parseGitHubUrl(repository.repositoryUrl);
    if (!ref) throw new NotFoundException('The repository no longer exists');
    return ref;
  }

  private async publish(
    ref: GitHubRepositoryRef,
    branch: string,
    review: ReviewResponse & {
      fixId: string;
      commitSha: string;
      fix: FixProposal;
    },
  ): Promise<{ number: number; url: string }> {
    const { commitSha, fix, fixId } = review;
    const { defaultBranch, ...repository } =
      await this.github.getRepository(ref);

    // Otherwise the pull request would contain other people's commits as well.
    const comparison = await this.read<{ ahead_by: number }>(
      repository,
      `/compare/${encodePath(defaultBranch)}...${commitSha}`,
    );
    if (comparison.ahead_by !== 0) {
      throw new UnprocessableEntityException(
        `Commit ${commitSha.slice(0, 7)} is not part of the branch ${defaultBranch}`,
      );
    }

    const base = await this.read<{ tree: { sha: string } }>(
      repository,
      `/git/commits/${commitSha}`,
    );
    const tree = [];
    for (const path of new Set(fix.edits.map((edit) => edit.filePath))) {
      const { mode, content } = await this.readFile(
        repository,
        base.tree.sha,
        path,
      );
      const edits = fix.edits.filter((edit) => edit.filePath === path);
      tree.push({
        path,
        mode,
        type: 'blob',
        content: applyEdits(content, edits),
      });
    }
    const newTree = await this.write<{ sha: string }>(
      repository,
      '/git/trees',
      {
        base_tree: base.tree.sha,
        tree,
      },
    );
    const title = pullRequestTitle(review);
    const commit = await this.write<{ sha: string }>(
      repository,
      '/git/commits',
      { message: title, tree: newTree.sha, parents: [commitSha] },
    );

    // The person may have changed their mind meanwhile.
    if ((await this.approvedReview(review.debugJobId)).fixId !== fixId) {
      throw new ConflictException('The fix changed meanwhile');
    }
    await this.createBranch(
      repository,
      branch,
      commit.sha,
      newTree.sha,
      commitSha,
    );
    return this.openPullRequest(repository, branch, defaultBranch, {
      title,
      body: pullRequestBody(review),
    });
  }

  /** Reads a file of a commit exactly as it is, with its mode. */
  private async readFile(
    ref: GitHubRepositoryRef,
    rootTree: string,
    path: string,
  ): Promise<{ mode: string; content: string }> {
    const segments = path.split('/');
    let sha = rootTree;
    let entry: TreeEntry | undefined;
    for (const [index, segment] of segments.entries()) {
      const { tree } = await this.read<{ tree: TreeEntry[] }>(
        ref,
        `/git/trees/${sha}`,
      );
      entry = tree.find((item) => item.path === segment);
      const isLast = index === segments.length - 1;
      if (entry?.type !== (isLast ? 'blob' : 'tree')) entry = undefined;
      if (!entry) break;
      sha = entry.sha;
    }
    // Not a symbolic link, whose content is a path.
    if (!entry || !['100644', '100755'].includes(entry.mode)) {
      throw new UnprocessableEntityException(`${path} is not a file on GitHub`);
    }
    const blob = await this.read<{ content: string }>(ref, `/git/blobs/${sha}`);
    const bytes = Buffer.from(blob.content, 'base64');
    const content = bytes.toString();
    // Writing it back would damage a file that is not UTF-8.
    if (!Buffer.from(content).equals(bytes)) {
      throw new UnprocessableEntityException(`${path} is not a UTF-8 file`);
    }
    return { mode: entry.mode, content };
  }

  private async createBranch(
    ref: GitHubRepositoryRef,
    branch: string,
    commit: string,
    tree: string,
    parent: string,
  ): Promise<void> {
    const created = await this.write(
      ref,
      '/git/refs',
      { ref: `refs/heads/${branch}`, sha: commit },
      [422],
    );
    if (created) return;
    // Left by an earlier attempt. Used only if it holds exactly this fix.
    const sha = await this.github.latestCommit(ref, branch);
    const existing = await this.read<{
      tree: { sha: string };
      parents: { sha: string }[];
    }>(ref, `/git/commits/${sha}`);
    if (existing.tree.sha !== tree || existing.parents[0]?.sha !== parent) {
      throw new ConflictException(
        `The branch ${branch} already exists with other content`,
      );
    }
  }

  private async openPullRequest(
    ref: GitHubRepositoryRef,
    branch: string,
    base: string,
    text: { title: string; body: string },
  ): Promise<{ number: number; url: string }> {
    type Result = { number: number; html_url: string };
    let result = await this.write<Result | null>(
      ref,
      '/pulls',
      { ...text, head: branch, base },
      [422],
    );
    if (!result) {
      const [existing] = await this.read<Result[]>(
        ref,
        `/pulls?state=all&head=${encodeURIComponent(`${ref.owner}:${branch}`)}`,
      );
      result = existing ?? null;
    }
    if (!result) {
      throw new UnprocessableEntityException(
        'GitHub refused to open the pull request',
      );
    }
    return { number: result.number, url: result.html_url };
  }

  private async read<T>(ref: GitHubRepositoryRef, path: string): Promise<T> {
    const body = await this.github.api(ref, 'GET', path);
    if (body === null) {
      throw new GitHubError(
        'NOT_FOUND',
        'The commit or repository no longer exists on GitHub',
      );
    }
    return body as T;
  }

  /** Returns null for the statuses in `expected`. */
  private async write<T>(
    ref: GitHubRepositoryRef,
    path: string,
    body: object,
    expected: number[] = [],
  ): Promise<T> {
    try {
      return (await this.github.api(ref, 'POST', path, body, expected)) as T;
    } catch (error) {
      // GitHub also responds 404 if a token lacks permissions.
      if (
        error instanceof GitHubError &&
        ['ACCESS_DENIED', 'NOT_FOUND'].includes(error.reason)
      ) {
        throw new GitHubError(
          'ACCESS_DENIED',
          `GITHUB_TOKEN may not write to ${ref.owner}/${ref.name}; it needs the permissions "Contents" and "Pull requests"`,
        );
      }
      throw error;
    }
  }
}
