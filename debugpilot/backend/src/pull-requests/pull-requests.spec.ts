import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { fakeGitHub } from '../../test/fake-github.js';
import { fakeModel } from '../../test/fake-model.js';
import { createGitRepository } from '../../test/git-fixture.js';
import { tempWorkspace } from '../../test/temp-workspace.js';
import { EnvGitHubCredentials } from '../github/github-credentials.js';
import { GitHubClient } from '../github/github.client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReviewsService } from '../reviews/reviews.service.js';
import { PullRequestsService } from './pull-requests.service.js';

const FIX_ID = 'f'.repeat(64);
const BRANCH = `debugpilot/fix-${'f'.repeat(12)}`;

function setup(review: object = {}) {
  const directory = tempWorkspace({});
  const source = createGitRepository(directory);
  source.commit({ 'README.md': 'first' });
  const files = {
    'src/a b.js': "const password = 'hunter2';\r\nold();\r\n",
    'run.sh': 'old\n',
    'other.js': 'other\n',
  };
  source.commit(files);
  chmodSync(join(directory, 'run.sh'), 0o755);
  source.link('link.js', 'other.js');
  const commitSha = source.commit({});
  // The branch has moved on since the job.
  source.commit({ 'other.js': 'newer\n' });
  const github = fakeGitHub(directory, source);
  vi.stubGlobal('fetch', vi.fn(github.fetch));

  const edit = (filePath: string, oldText: string, newText: string) => ({
    filePath,
    startLine: 1,
    oldText,
    newText,
  });
  const current = {
    debugJobId: 'job-1',
    reviewStatus: 'APPROVED',
    fixId: FIX_ID,
    commitSha,
    errorMessage: 'private error',
    diagnosis: { rootCause: 'Wrong call, see @octocat and #12' },
    fix: {
      summary:
        'Calls the right function. Closes #12 ![x](https://evil.example/x)',
      edits: [
        edit('src/a b.js', 'old();', 'fresh();'),
        edit('run.sh', 'old', 'new'),
      ],
      sideEffects: ['<img src=x>'],
      verificationSteps: [],
    },
    testRun: { verdict: 'FIXED', command: 'npm test' },
    ...review,
  };
  const find = vi.fn(async () => current);
  const DebugJob = fakeModel();
  const Repository = fakeModel();
  const PullRequest = fakeModel();
  DebugJob.first.mockResolvedValue({ repositoryId: 'r' });
  Repository.first.mockResolvedValue({
    repositoryUrl: 'https://github.com/octo/demo',
  });
  PullRequest.first.mockResolvedValue(null);
  PullRequest.create.mockImplementation(async (row: object) => row);
  const credentials = new EnvGitHubCredentials();
  const service = new PullRequestsService(
    {
      db: { orm: { public: { DebugJob, Repository, PullRequest } } },
    } as never as PrismaService,
    { find } as never as ReviewsService,
    new GitHubClient(credentials),
    credentials,
  );
  return {
    ...source,
    ...github,
    service,
    commitSha,
    current,
    find,
    PullRequest,
    DebugJob,
  };
}

describe('PullRequestsService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => vi.stubEnv('GITHUB_TOKEN', 'secret-token'));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('opens a pull request with exactly the approved change', async () => {
    const { service, git, commitSha, pulls, requests, DebugJob } = setup();
    const main = git('rev-parse', 'main');
    const { pullRequest, created } = await service.create('job-1');
    expect(created).toBe(true);
    expect(pullRequest).toEqual({
      debugJobId: 'job-1',
      fixId: FIX_ID,
      number: 1,
      url: 'https://github.com/octo/demo/pull/1',
      branch: BRANCH,
    });
    // One commit on the tested one; secrets, modes and line breaks are kept.
    expect(git('rev-parse', `${BRANCH}^`)).toBe(commitSha);
    expect(git('diff', '--summary', commitSha, BRANCH)).toBe('');
    expect(git('diff', '--numstat', commitSha, BRANCH)).toBe(
      '1\t1\trun.sh\n1\t1\tsrc/a b.js',
    );
    expect(git('cat-file', 'blob', `${BRANCH}:src/a b.js`)).toBe(
      "const password = 'hunter2';\r\nfresh();",
    );
    expect(git('rev-parse', 'main')).toBe(main);
    expect(requests).toEqual([
      '/git/trees',
      '/git/commits',
      '/git/refs',
      '/pulls',
    ]);
    expect(pulls[0]).toMatchObject({ head: BRANCH, base: 'main' });
    expect(DebugJob.updateFirst).toHaveBeenCalledWith({ status: 'PR_CREATED' });
  });

  it('publishes no private data, notifications, links or images', async () => {
    const { service, pulls } = setup();
    await service.create('job-1');
    const { title, body } = pulls[0]!;
    expect(title).toContain('Calls the right function');
    expect(body).toContain('pass with it');
    expect(title + body).not.toMatch(/private error|@octocat|#12/);
    // GitHub shows titles as plain text.
    expect(body).not.toMatch(/!\[|https:\/\/evil|[^\\]<img/);
  });

  it('continues an attempt that failed half-way', async () => {
    const { service, denied, git, pulls } = setup();
    denied.set('POST /pulls', 500);
    await expect(service.create('job-1')).rejects.toMatchObject({
      status: 502,
    });
    const branch = git('rev-parse', BRANCH);
    denied.clear();
    await service.create('job-1');
    expect(git('rev-parse', BRANCH)).toBe(branch);
    expect(pulls).toHaveLength(1);
    // The row was lost, but the pull request exists.
    const { pullRequest } = await service.create('job-1');
    expect(pullRequest.number).toBe(1);
    expect(pulls).toHaveLength(1);
  });

  it('does not touch a branch with other content', async () => {
    const { service, git, pulls } = setup();
    git('branch', BRANCH, 'main');
    await expect(service.create('job-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(git('rev-parse', BRANCH)).toBe(git('rev-parse', 'main'));
    expect(pulls).toHaveLength(0);
  });

  it('returns a stored pull request without asking GitHub', async () => {
    const { service, PullRequest, requests } = setup();
    PullRequest.first.mockResolvedValue({ number: 5 });
    expect(await service.create('job-1')).toEqual({
      pullRequest: { number: 5 },
      created: false,
    });
    expect(requests).toEqual([]);
  });

  it.each(['PENDING', 'REJECTED', 'NOT_READY'])(
    'refuses a fix that is %s',
    async (reviewStatus) => {
      const { service, requests } = setup({ reviewStatus });
      await expect(service.create('job-1')).rejects.toMatchObject({
        status: 409,
      });
      expect(requests).toEqual([]);
    },
  );

  it('creates no branch if the approval is withdrawn meanwhile', async () => {
    const { service, find, current, requests } = setup();
    find.mockResolvedValueOnce(current);
    find.mockResolvedValue({ ...current, reviewStatus: 'REJECTED' });
    await expect(service.create('job-1')).rejects.toMatchObject({
      status: 409,
    });
    expect(requests).not.toContain('/git/refs');
  });

  it('refuses a commit that is not on the default branch', async () => {
    const { service, git, current, requests } = setup();
    git('checkout', '--quiet', '-b', 'feature', current.commitSha);
    git('commit', '--quiet', '--allow-empty', '-m', 'x');
    current.commitSha = git('rev-parse', 'HEAD');
    await expect(service.create('job-1')).rejects.toMatchObject({
      status: 422,
    });
    expect(requests).toEqual([]);
  });

  it.each(['link.js', 'missing.js', 'src'])(
    'refuses to edit %s',
    async (path) => {
      const { service, current, requests } = setup();
      current.fix.edits[0]!.filePath = path;
      await expect(service.create('job-1')).rejects.toMatchObject({
        status: 422,
      });
      expect(requests).toEqual([]);
    },
  );

  it('explains missing permissions and a missing token', async () => {
    const { service, denied } = setup();
    for (const status of [403, 404]) {
      denied.set('POST /git/trees', status);
      await expect(service.create('job-1')).rejects.toMatchObject({
        status: 422,
        message: expect.stringContaining('needs the permissions'),
      });
    }
    vi.stubEnv('GITHUB_TOKEN', '');
    await expect(service.create('job-1')).rejects.toMatchObject({
      status: 503,
    });
  });
});
