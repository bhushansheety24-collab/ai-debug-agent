import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../app.setup.js';
import { DebugJobsController } from './debug-jobs.controller.js';
import { DebugJobsService } from './debug-jobs.service.js';

const URL = '/api/v1/debug/jobs';
const ID = '01a2a848-c6ba-71ed-b116-013204fdd2cd';
const valid = { repositoryId: ID, errorMessage: 'boom', commitSha: 'abc123' };

describe('DebugJobsController', () => {
  let app: INestApplication<App>;
  const service = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    updateStatus: vi.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DebugJobsController],
      providers: [{ provide: DebugJobsService, useValue: service }],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(() => app.close());

  it.each([
    [true, 201],
    [false, 200],
  ])('responds to a creation (created: %s) with %i', async (created, code) => {
    const job = { id: ID, status: 'QUEUED', errorMessage: 'boom' };
    service.create.mockResolvedValue({ job, created });
    await request(app.getHttpServer())
      .post(URL)
      .send(valid)
      .expect(code)
      .expect({ id: ID, status: 'QUEUED' });
  });

  it.each([
    ['an empty body', {}],
    ['a malformed repositoryId', { ...valid, repositoryId: 'repository-123' }],
    ['a blank errorMessage', { ...valid, errorMessage: '  ' }],
    ['a non-string errorMessage', { ...valid, errorMessage: 5 }],
    [
      'an oversized errorMessage',
      { ...valid, errorMessage: 'x'.repeat(20001) },
    ],
    ['a NUL character', { ...valid, errorMessage: 'a\0b' }],
    ['a malformed commitSha', { ...valid, commitSha: 'main' }],
    ['a missing commitSha', { ...valid, commitSha: undefined }],
    ['an unknown property', { ...valid, status: 'APPROVED' }],
  ])('rejects %s', async (_name, body) => {
    await request(app.getHttpServer()).post(URL).send(body).expect(400);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('applies pagination defaults and converts query values', async () => {
    service.findAll.mockResolvedValue([]);
    await request(app.getHttpServer()).get(URL).expect(200);
    await request(app.getHttpServer()).get(`${URL}?limit=5&offset=10`);
    expect(service.findAll.mock.calls).toEqual([
      [{ limit: 50, offset: 0 }],
      [{ limit: 5, offset: 10 }],
    ]);
    await request(app.getHttpServer()).get(`${URL}?limit=101`).expect(400);
  });

  it('rejects malformed IDs and unknown statuses', async () => {
    const http = request(app.getHttpServer());
    await http.get(`${URL}/not-a-uuid`).expect(400);
    await http.patch(`${URL}/${ID}/status`).send({}).expect(400);
    await http
      .patch(`${URL}/${ID}/status`)
      .send({ status: 'RUNNING' })
      .expect(400);
    expect(service.updateStatus).not.toHaveBeenCalled();
  });
});
