import { Module } from '@nestjs/common';
import {
  EnvGitHubCredentials,
  GitHubCredentials,
} from './github-credentials.js';
import { GitHubClient } from './github.client.js';

@Module({
  providers: [
    GitHubClient,
    { provide: GitHubCredentials, useClass: EnvGitHubCredentials },
  ],
  exports: [GitHubClient, GitHubCredentials],
})
export class GitHubModule {}
