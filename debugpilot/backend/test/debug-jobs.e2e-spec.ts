import { randomUUID } from 'node:crypto';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DEBUG_JOBS_QUEUE } from '../src/debug-jobs/debug-jobs.queue.js';
import { DebugJobsService } from '../src/debug-jobs/debug-jobs.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DebugJobsWorker } from '../src/worker/debug-jobs.worker.js';
import { WorkerModule } from '../src/worker/worker.module.js';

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
    request(target.getHttpServer()).post(JOBS_URL).send(body);
  const statusOf = async (id: string): Promise<string> =>
    (await request(app.getHttpServer()).get(`${JOBS_URL}/${id}`)).body.status;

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
      repositoryUrl: 'https://example.com/example.git',
    });
    repositoryId = repository.id;
  });

  afterAll(async () => {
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

    const http = request(app.getHttpServer());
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
    const http = request(app.getHttpServer());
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
    await request(app.getHttpServer())
      .patch(`${JOBS_URL}/${id}/status`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    const next = await post(input).expect(201);
    expect(next.body.id).not.toBe(id);
    // Reopening the first would leave two unfinished duplicates.
    await request(app.getHttpServer())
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
    const simulate = vi.spyOn(DebugJobsWorker.prototype, 'simulateProcessing');

    beforeAll(async () => {
      await queue.obliterate({ force: true });
      const moduleRef = await Test.createTestingModule({
        imports: [WorkerModule],
      }).compile();
      process.env['REDIS_URL'] = TEST_REDIS_URL;
      workerApp = await moduleRef.init();
    });
    afterAll(() => workerApp?.close());

    it('processes a job to COMPLETED', async () => {
      let during: string | undefined;
      simulate.mockImplementationOnce(async (job) => {
        during = await statusOf(job.id);
      });
      const { body } = await post(newJob()).expect(201);
      await vi.waitFor(
        async () => expect(await statusOf(body.id)).toBe('COMPLETED'),
        5_000,
      );
      expect(during).toBe('ANALYZING');
    });

    it('retries a failing job, then marks it FAILED', async () => {
      simulate.mockClear();
      simulate.mockRejectedValue(new Error('simulated failure'));
      const { body } = await post(newJob()).expect(201);
      await vi.waitFor(
        async () => expect(await statusOf(body.id)).toBe('FAILED'),
        10_000,
      );
      expect(simulate).toHaveBeenCalledTimes(3);
      expect(await (await queue.getJob(body.id))?.getState()).toBe('failed');
    }, 15_000);
  });
});
