import { Logger } from '@nestjs/common';
import { fakeModel } from '../../test/fake-model.js';
import type { DebugJob } from '../debug-jobs/debug-job-status.js';
import type { GitHubCredentials } from '../github/github-credentials.js';
import { GitHubError, type GitHubClient } from '../github/github.client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CheckoutError, PermanentCheckoutError } from './checkout.errors.js';
import type { GitService } from './git.service.js';
import { RepositoryCheckoutService } from './repository-checkout.service.js';
import type { RepositoryScanner } from './repository-scanner.js';
import type { WorkspaceManager } from './workspace.manager.js';

const SHA = 'a'.repeat(40);
const job = { id: 'job', repositoryId: 'r', commitSha: SHA } as DebugJob;
const scan = { filesScanned: 1, languages: [] };

function setup() {
  const Repository = fakeModel();
  const DebugJob = fakeModel();
  Repository.first.mockResolvedValue({
    repositoryUrl: 'https://github.com/octo/demo',
    visibility: 'PUBLIC',
  });
  const github = { resolveCommitSha: vi.fn().mockResolvedValue(SHA) };
  const credentials = { getToken: vi.fn().mockResolvedValue('token') };
  const git = {
    checkoutCommit: vi.fn().mockResolvedValue({ sha: SHA, fileCount: 1 }),
  };
  const workspaces = {
    create: vi.fn().mockResolvedValue('/nonexistent'),
    remove: vi.fn(),
  };
  const scanner = { scan: vi.fn().mockResolvedValue(scan) };
  const service = new RepositoryCheckoutService(
    {
      db: { orm: { public: { Repository, DebugJob } } },
    } as never as PrismaService,
    github as never as GitHubClient,
    credentials as never as GitHubCredentials,
    git as never as GitService,
    workspaces as never as WorkspaceManager,
    scanner as never as RepositoryScanner,
  );
  const updates = () => DebugJob.updateFirst.mock.calls.map(([data]) => data);
  return { Repository, github, git, workspaces, scanner, service, updates };
}

describe('RepositoryCheckoutService', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('checks out, scans and records the results', async () => {
    const { service, github, git, workspaces, updates } = setup();
    await service.prepare(job);
    expect(git.checkoutCommit).toHaveBeenCalledWith({
      url: 'https://github.com/octo/demo.git',
      sha: SHA,
      directory: '/nonexistent',
      token: null,
    });
    expect(updates()).toEqual([
      expect.objectContaining({ checkoutStatus: 'IN_PROGRESS' }),
      {
        checkoutStatus: 'CHECKED_OUT',
        checkedOutSha: SHA,
        workspaceFileCount: 1,
        workspaceSizeBytes: 0,
      },
      { repositoryScan: scan },
    ]);
    expect(github.resolveCommitSha).not.toHaveBeenCalled();
    expect(workspaces.remove).not.toHaveBeenCalled();
  });

  it('expands abbreviated SHAs before the checkout', async () => {
    const { service, github, git } = setup();
    await service.prepare({ ...job, commitSha: 'aaaa' });
    expect(github.resolveCommitSha).toHaveBeenCalledWith(
      { owner: 'octo', name: 'demo' },
      'aaaa',
    );
    expect(git.checkoutCommit).toHaveBeenCalledWith(
      expect.objectContaining({ sha: SHA }),
    );
  });

  it.each([
    ['NOT_FOUND', PermanentCheckoutError],
    ['UNAVAILABLE', CheckoutError],
  ] as const)('turns %s into the right error', async (reason, type) => {
    const { service, github, git, updates } = setup();
    github.resolveCommitSha.mockRejectedValue(new GitHubError(reason, 'why'));
    await expect(
      service.prepare({ ...job, commitSha: 'aaaa' }),
    ).rejects.toBeInstanceOf(type);
    expect(git.checkoutCommit).not.toHaveBeenCalled();
    expect(updates().at(-1)).toEqual({
      checkoutStatus: 'FAILED',
      checkoutError: 'why',
    });
  });

  it.each([
    ['a deleted repository', null, SHA],
    ['a foreign URL', { repositoryUrl: 'https://evil.com/a/b' }, SHA],
    ['a missing SHA', { repositoryUrl: 'https://github.com/a/b' }, null],
  ])('fails for good on %s', async (_name, repository, commitSha) => {
    const { service, Repository, git } = setup();
    Repository.first.mockResolvedValue(repository);
    await expect(service.prepare({ ...job, commitSha })).rejects.toThrow(
      PermanentCheckoutError,
    );
    expect(git.checkoutCommit).not.toHaveBeenCalled();
  });

  it('cleans up and hides the details of unexpected errors', async () => {
    const { service, git, workspaces, updates } = setup();
    git.checkoutCommit.mockRejectedValue(new Error('ENOSPC /secret/path'));
    workspaces.remove.mockRejectedValue(new Error('also broken'));
    await expect(service.prepare(job)).rejects.toThrow('ENOSPC');
    expect(workspaces.remove).toHaveBeenCalledWith('job');
    expect(updates().at(-1)).toEqual({
      checkoutStatus: 'FAILED',
      checkoutError: 'Unexpected error; see the worker log',
    });
  });
});
