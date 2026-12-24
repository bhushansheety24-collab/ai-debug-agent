import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DebugJobsQueue } from '../src/debug-jobs/debug-jobs.queue.js';
import {
  GitHubClient,
  GitHubError,
  type GitHubRepository,
} from '../src/github/github.client.js';
import { logIn } from './log-in.js';

const URL = '/api/v1/repositories';

// Requires a migrated PostgreSQL. GitHub and the job queue are mocked.
describe('Repositories (e2e)', () => {
  let app: INestApplication<App>;
  const github = { getRepository: vi.fn(), latestCommit: vi.fn() };
  const name = `demo-${randomUUID()}`;
  const metadata: GitHubRepository = {
    // Outside the range GitHub uses today, so it cannot match a real row.
    githubId: 2 ** 47 + randomInt(2 ** 40),
    owner: 'octo',
    name,
    url: `https://github.com/octo/${name}`,
    defaultBranch: 'main',
    visibility: 'PUBLIC',
  };
  let login: Awaited<ReturnType<typeof logIn>>;
  const http = () => login.client;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GitHubClient)
      .useValue(github)
      .overrideProvider(DebugJobsQueue)
      .useValue({ add: vi.fn(), onReady: vi.fn() })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    login = await logIn(app);
  });
  afterAll(async () => {
    await login?.remove();
    await app?.close();
  });

  it('registers, refreshes, lists, returns and deletes a repository', async () => {
    github.getRepository.mockResolvedValue(metadata);
    const body = { repositoryUrl: `${metadata.url}.git` };
    const { body: created } = await http().post(URL).send(body).expect(201);
    const { url, ...stored } = metadata;
    expect(created).toMatchObject({
      ...stored,
      repositoryUrl: url,
      userId: null,
    });

    github.getRepository.mockResolvedValue({
      ...metadata,
      defaultBranch: 'develop',
    });
    const { body: again } = await http().post(URL).send(body).expect(200);
    expect(again).toEqual({ ...created, defaultBranch: 'develop' });

    const one = `${URL}/${created.id}`;
    expect((await http().get(one).expect(200)).body).toEqual(again);
    github.latestCommit.mockResolvedValue('a'.repeat(40));
    expect((await http().get(`${one}/latest-commit`).expect(200)).body).toEqual(
      { branch: 'develop', sha: 'a'.repeat(40) },
    );
    const { body: list } = await http().get(`${URL}?limit=100`).expect(200);
    expect(list).toContainEqual(again);

    const { body: job } = await http()
      .post('/api/v1/debug/jobs')
      .send({ repositoryId: created.id, errorMessage: 'x', commitSha: 'abc1' })
      .expect(201);
    await http().delete(one).expect(409);
    await http()
      .patch(`/api/v1/debug/jobs/${job.id}/status`)
      .send({ status: 'CANCELLED' })
      .expect(200);

    await http().delete(one).expect(204);
    await http().get(one).expect(404);
    await http().delete(one).expect(404);
    await http().get(`/api/v1/debug/jobs/${job.id}`).expect(404);
  });

  it('rejects invalid input and reports missing repositories', async () => {
    github.getRepository.mockClear();
    for (const body of [
      {},
      { repositoryUrl: 5 },
      { repositoryUrl: 'http://github.com/a/b' },
      { repositoryUrl: 'https://evil.com/a/b' },
      { repositoryUrl: metadata.url, visibility: 'PUBLIC' },
    ]) {
      await http().post(URL).send(body).expect(400);
    }
    expect(github.getRepository).not.toHaveBeenCalled();
    await http().get(`${URL}/nope`).expect(400);
    await http().delete(`${URL}/nope`).expect(400);

    github.getRepository.mockRejectedValue(
      new GitHubError('NOT_FOUND', 'missing'),
    );
    const { body } = await http()
      .post(URL)
      .send({ repositoryUrl: 'https://github.com/a/missing' })
      .expect(404);
    expect(body.message).toBe('missing');
  });
});
