import { Injectable } from '@nestjs/common';
import type { GitHubRepositoryRef } from './github-url.js';

/**
 * Supplies the token used for a repository. To support private repositories,
 * bind an implementation in GitHubModule that returns the installation token of
 * a GitHub App, and lift the visibility check in RepositoriesService.
 */
export abstract class GitHubCredentials {
  abstract getToken(repository: GitHubRepositoryRef): Promise<string | null>;
}

/** Optional GITHUB_TOKEN. For public repositories it only raises rate limits. */
@Injectable()
export class EnvGitHubCredentials extends GitHubCredentials {
  async getToken(): Promise<string | null> {
    return process.env['GITHUB_TOKEN'] || null;
  }
}
