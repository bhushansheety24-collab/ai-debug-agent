import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { GitService } from '../src/checkout/git.service.js';
import { DEBUG_JOBS_QUEUE } from '../src/debug-jobs/debug-jobs.queue.js';
import { DebugJobsService } from '../src/debug-jobs/debug-jobs.service.js';
import { GitHubClient, GitHubError } from '../src/github/github.client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkerModule } from '../src/worker/worker.module.js';
import { createGitRepository, LocalGitService } from './git-fixture.js';
import { logIn } from './log-in.js';

// Requires a migrated PostgreSQL (DATABASE_URL) and a running Redis. Uses its
// own Redis database so that a development worker never sees these jobs.
const TEST_REDIS_URL =
  process.env['TEST_REDIS_URL'] || 'redis://localhost:6379/15';
const JOBS_URL = '/api/v1/debug/jobs';

async function startApi(redisUrl: string): Promise<INestApplication<App>> {
  process.env['REDIS_URL'] = redisUrl;
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  return app.init();
}

describe('Debug jobs (e2e)', () => {
  let app: INestApplication<App>;
  let login: Awaited<ReturnType<typeof logIn>>;
  let redis: Redis;
  let queue: Queue;
  let userId: string;
  let repositoryId: string;

  const newJob = (errorMessage = `TypeError ${randomUUID()}`) => ({
    repositoryId,
    errorMessage,
    commitSha: 'abc123',
  });
  const post = (body: object, target = app) =>
    request(target.getHttpServer())
      .post(JOBS_URL)
      .set('Cookie', login.cookie)
      .send(body);
  const statusOf = async (id: string): Promise<string> =>
    (await login.client.get(`${JOBS_URL}/${id}`)).body.status;

  beforeAll(async () => {
    // Would enqueue jobs of the development database into the test queue.
    vi.spyOn(
      DebugJobsService.prototype,
      'enqueueWaitingJobs',
    ).mockResolvedValue();

    redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
    queue = new Queue(DEBUG_JOBS_QUEUE, { connection: redis });
    await queue.obliterate({ force: true });

    app = await startApi(TEST_REDIS_URL);
    login = await logIn(app);
    const { User, Repository } = app.get(PrismaService).db.orm.public;
    const user = await User.create({
      name: 'E2E',
      email: `${randomUUID()}@example.com`,
      password: 'not-a-real-hash',
    });
    userId = user.id;
    const repository = await Repository.create({
      userId,
      name: 'example',
      repositoryUrl: 'https://github.com/octo/example',
    });
    repositoryId = repository.id;
  });

  afterAll(async () => {
    await login?.remove();
    await app
      ?.get(PrismaService)
      .db.orm.public.User.where({ id: userId })
      .deleteAll();
    await queue?.obliterate({ force: true });
    await app?.close();
    redis?.disconnect();
  });

  it('creates, enqueues, lists, returns and updates a job', async () => {
    const input = newJob();
    const created = await post(input).expect(201);
    const { id } = created.body;
    expect(created.body).toEqual({ id, status: 'QUEUED' });
    expect((await queue.getJob(id))?.data).toEqual({ debugJobId: id });

    const http = login.client;
    const { body: job } = await http.get(`${JOBS_URL}/${id}`).expect(200);
    expect(job).toMatchObject({ id, status: 'QUEUED', ...input });
    const { body: list } = await http.get(`${JOBS_URL}?limit=1`).expect(200);
    expect(list).toEqual([job]);

    const { body: updated } = await http
      .patch(`${JOBS_URL}/${id}/status`)
      .send({ status: 'AWAITING_APPROVAL' })
      .expect(200);
    expect(updated.status).toBe('AWAITING_APPROVAL');
    expect(updated.updatedAt > job.updatedAt).toBe(true);
  });

  it('returns 404 for unknown repositories and jobs', async () => {
    await post({ ...newJob(), repositoryId: randomUUID() }).expect(404);
    const url = `${JOBS_URL}/${randomUUID()}`;
    const http = login.client;
    await http.get(url).expect(404);
    await http.patch(`${url}/status`).send({ status: 'FAILED' }).expect(404);
  });

  it('creates one job for simultaneous duplicates, until it finishes', async () => {
    const input = newJob();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => post(input)),
    );
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 200)).toHaveLength(4);
    const ids = new Set(responses.map((r) => r.body.id));
    expect(ids.size).toBe(1);

    const [id] = ids;
    await login.client
      .patch(`${JOBS_URL}/${id}/status`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    const next = await post(input).expect(201);
    expect(next.body.id).not.toBe(id);
    // Reopening the first would leave two unfinished duplicates.
    await login.client
      .patch(`${JOBS_URL}/${id}/status`)
      .send({ status: 'PENDING' })
      .expect(409);
  });

  it('accepts jobs as PENDING while Redis is down', async () => {
    const offline = await startApi('redis://localhost:1');
    try {
      const input = newJob();
      const { body } = await post(input, offline).expect(201);
      expect(body.status).toBe('PENDING');
      // Repeating the request once Redis is back enqueues the same job.
      const retried = await post(input).expect(200);
      expect(retried.body).toEqual({ id: body.id, status: 'QUEUED' });
    } finally {
      await offline.close();
    }
  });

  describe('worker', () => {
    let workerApp: INestApplicationContext;
    let temp: string;
    let oldSha: string;
    let newSha: string;
    const github = { resolveCommitSha: vi.fn() };
    const jobRow = (id: string) =>
      app.get(PrismaService).db.orm.public.DebugJob.where({ id }).first();
    const submit = async (commitSha: string): Promise<string> =>
      (await post({ ...newJob(), commitSha }).expect(201)).body.id;
    const waitForStatus = (id: string, status: string) =>
      vi.waitFor(async () => expect(await statusOf(id)).toBe(status), {
        timeout: 10_000,
        interval: 50,
      });

    beforeAll(async () => {
      await queue.obliterate({ force: true });
      temp = mkdtempSync(join(tmpdir(), 'debugpilot-e2e-'));
      LocalGitService.source = join(temp, 'source');
      const source = createGitRepository(LocalGitService.source);
      oldSha = source.commit({
        'package.json': '{"dependencies":{"express":"^5"}}',
        'src/index.js': 'throw new Error("old")',
        '.env': 'SECRET=hunter2',
      });
      newSha = source.commit({ 'src/index.js': 'console.log("new")' });

      process.env['WORKSPACE_ROOT'] = join(temp, 'workspaces');
      process.env['REDIS_URL'] = TEST_REDIS_URL;
      const moduleRef = await Test.createTestingModule({
        imports: [WorkerModule],
      })
        .overrideProvider(GitService)
        .useClass(LocalGitService)
        .overrideProvider(GitHubClient)
        .useValue(github)
        .compile();
      workerApp = await moduleRef.init();
    });
    afterAll(async () => {
      await workerApp?.close();
      rmSync(temp, { recursive: true, force: true });
    });

    it('checks out the exact commit, scans it and completes the job', async () => {
      const id = await submit(oldSha);
      await waitForStatus(id, 'COMPLETED');

      const { body } = await login.client.get(`${JOBS_URL}/${id}`);
      expect(body).toMatchObject({
        commitSha: oldSha,
        checkedOutSha: oldSha,
        checkoutStatus: 'CHECKED_OUT',
        checkoutError: null,
        workspaceFileCount: 3,
        repositoryScan: {
          frameworks: ['Express'],
          sourceDirectories: ['src'],
          skipped: { sensitive: 1 },
        },
      });
      expect(body.workspaceSizeBytes).toBeGreaterThan(0);
      expect(body).not.toHaveProperty('workspacePath');
      expect(JSON.stringify(body)).not.toMatch('hunter2');

      const workspacePath = (await jobRow(id))?.workspacePath;
      expect(workspacePath?.endsWith(id)).toBe(true);
      expect(readFileSync(join(workspacePath!, 'src/index.js'), 'utf8')).toBe(
        'throw new Error("old")',
      );
    });

    it('keeps the requested and the checked-out SHA apart', async () => {
      github.resolveCommitSha.mockResolvedValueOnce(newSha);
      const id = await submit(newSha.slice(0, 8));
      await waitForStatus(id, 'COMPLETED');
      expect(await jobRow(id)).toMatchObject({
        commitSha: newSha.slice(0, 8),
        checkedOutSha: newSha,
      });
    });

    it('fails at once, without a workspace, on a missing commit', async () => {
      const id = await submit('d'.repeat(40));
      await waitForStatus(id, 'FAILED');
      expect((await queue.getJob(id))?.attemptsMade).toBe(1);
      const job = await jobRow(id);
      expect(job).toMatchObject({
        checkoutStatus: 'FAILED',
        checkedOutSha: null,
        checkoutError: `Commit ${'d'.repeat(40)} does not exist in the repository`,
      });
      await vi.waitFor(async () =>
        expect((await jobRow(id))?.workspacePath).toBeNull(),
      );
      expect(existsSync(join(temp, 'workspaces', id))).toBe(false);
    });

    it('retries temporary problems, then marks the job FAILED', async () => {
      github.resolveCommitSha.mockClear();
      github.resolveCommitSha.mockRejectedValue(
        new GitHubError('UNAVAILABLE', 'GitHub could not be reached'),
      );
      const id = await submit('abc123');
      await waitForStatus(id, 'FAILED');
      expect(github.resolveCommitSha).toHaveBeenCalledTimes(3);
      expect(await (await queue.getJob(id))?.getState()).toBe('failed');
    }, 15_000);
  });
});
