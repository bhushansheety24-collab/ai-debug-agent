import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const AUTH = '/api/v1/auth';

// Requires a migrated PostgreSQL.
describe('Login (e2e)', () => {
  let app: INestApplication<App>;
  const email = `${randomUUID()}@example.com`;
  const password = 'correct horse battery';
  const http = () => request(app.getHttpServer());
  const user = () => app.get(PrismaService).db.orm.public.User.where({ email });

  beforeAll(async () => {
    vi.stubEnv('ALLOW_REGISTRATION', 'true');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => {
    await user().deleteAll();
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('protects everything but health and login', async () => {
    const id = randomUUID();
    const job = `/debug/jobs/${id}`;
    for (const [method, path] of [
      ['get', '/repositories'],
      ['post', '/repositories'],
      ['delete', `/repositories/${id}`],
      ['get', `/repositories/${id}/latest-commit`],
      ['get', '/debug/jobs'],
      ['post', '/debug/jobs'],
      ['patch', `${job}/status`],
      ['get', `${job}/review`],
      ['post', `${job}/review`],
      ['post', `${job}/run`],
      ['post', `${job}/pull-requests`],
      ['post', `${job}/fix-proposal`],
      ['post', `${job}/test-run`],
      ['post', '/ai/analyze'],
    ] as const) {
      await http()[method](`/api/v1${path}`).expect(401);
    }
    await http().get('/api/v1/health').expect(200);
    await http()
      .get('/api/v1/repositories')
      .set('Cookie', 'debugpilot_session=made-up')
      .expect(401);
  });

  it('registers, logs out and logs in', async () => {
    const registration = { name: ' Ada ', email: ` ${email} `, password };
    const { body, headers } = await http()
      .post(`${AUTH}/register`)
      .set('X-Forwarded-Proto', 'https')
      .send(registration)
      .expect(201);
    expect(body).toEqual({ id: expect.any(String), name: 'Ada', email });
    const [cookie] = headers['set-cookie'] as unknown as string[];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const stored = await user().first();
    expect(stored?.password).toMatch(/^scrypt\$/);
    await http().post(`${AUTH}/register`).send(registration).expect(409);

    const session = cookie!.split(';')[0]!;
    const mine = () =>
      http().get('/api/v1/repositories').set('Cookie', session);
    await mine().expect(200);
    const { body: state } = await http()
      .get(`${AUTH}/session`)
      .set('Cookie', session);
    expect(state).toEqual({ user: body, canRegister: true });
    await http().post(`${AUTH}/logout`).set('Cookie', session).expect(204);
    // Also for someone who copied the cookie.
    await mine().expect(401);

    const login = (input: object) => http().post(`${AUTH}/login`).send(input);
    const { body: wrong } = await login({ email, password: 'x' }).expect(401);
    const { body: unknown } = await login({
      email: 'nobody@example.com',
      password,
    }).expect(401);
    expect(unknown).toEqual(wrong);
    await login({ email: email.toUpperCase(), password }).expect(200);
    await login({ email, password: { not: 'x' } }).expect(400);
  });

  it('refuses requests that another website makes', async () => {
    const login = (origin: string) =>
      http()
        .post(`${AUTH}/login`)
        .set('Host', 'debugpilot.example')
        .set('Origin', origin)
        .send({ email, password });
    await login('https://evil.example').expect(403);
    await login('null').expect(403);
    await login('https://debugpilot.example').expect(200);
  });

  it('closes registration after the first account', async () => {
    vi.stubEnv('ALLOW_REGISTRATION', '');
    await http()
      .post(`${AUTH}/register`)
      .send({ name: 'Eve', email: `x${email}`, password })
      .expect(403);
    const { body } = await http().get(`${AUTH}/session`).expect(200);
    expect(body).toEqual({ user: null, canRegister: false });
  });
});
