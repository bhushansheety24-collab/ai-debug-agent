import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Requires a running, migrated PostgreSQL database (DATABASE_URL).
describe('DebugPilot API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /api/v1/health returns the service status', () =>
    request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect({ status: 'ok', service: 'DebugPilot API' }));

  it('does not serve routes outside the global prefix', () =>
    request(app.getHttpServer()).get('/health').expect(404));

  it('persists related records, enforces unique email and cascades deletes', async () => {
    const { User, Repository, DebugJob } = app.get(PrismaService).db.orm.public;
    const email = `${randomUUID()}@example.com`;
    const input = { name: 'Test User', email, password: 'not-a-real-hash' };

    const user = await User.create(input);
    try {
      const repository = await Repository.create({
        userId: user.id,
        name: 'example',
        repositoryUrl: 'https://example.com/example.git',
      });
      const job = await DebugJob.create({
        repositoryId: repository.id,
        errorMessage: 'TypeError: x is undefined',
      });

      expect(job.status).toBe('PENDING');
      expect(job.createdAt).toBeInstanceOf(Date);
      expect(job.updatedAt).toBeInstanceOf(Date);
      await expect(User.create(input)).rejects.toThrow();

      await User.where({ id: user.id }).deleteAll();
      expect(await DebugJob.where({ id: job.id }).first()).toBeNull();
    } finally {
      await User.where({ id: user.id }).deleteAll();
    }
  });
});
