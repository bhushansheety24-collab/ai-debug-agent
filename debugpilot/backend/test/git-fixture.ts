import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Injectable } from '@nestjs/common';
import {
  GitService,
  type CheckoutRequest,
} from '../src/checkout/git.service.js';

/** Clones from a repository on disk in place of any GitHub repository. */
@Injectable()
export class LocalGitService extends GitService {
  static source = '';
  protected override readonly allowedProtocol = 'file';

  override checkoutCommit(request: CheckoutRequest) {
    return super.checkoutCommit({
      ...request,
      url: `file://${LocalGitService.source}`,
    });
  }
}

/** Creates a Git repository that, like GitHub, serves any commit by its SHA. */
export function createGitRepository(directory: string) {
  mkdirSync(directory, { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env['PATH'],
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');

  return {
    git,
    link: (path: string, target: string) =>
      symlinkSync(target, join(directory, path)),
    commit(files: Record<string, string>): string {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(directory, path)), { recursive: true });
        writeFileSync(join(directory, path), content);
      }
      git('add', '--all', '--force');
      git('commit', '--quiet', '--message', 'test');
      return git('rev-parse', 'HEAD');
    },
  };
}
