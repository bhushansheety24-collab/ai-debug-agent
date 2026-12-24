import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { SESSION_COOKIE } from '../src/auth/auth.guard.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/** Creates a user and returns a client that sends its session. */
export async function logIn(app: INestApplication<App>) {
  const { User } = app.get(PrismaService).db.orm.public;
  const user = await User.create({
    name: 'Test User',
    email: `${randomUUID()}@example.com`,
    password: 'not-a-real-hash',
  });
  const token = await app.get(AuthService).createSession(user.id);
  const cookie = `${SESSION_COOKIE}=${token}`;
  return {
    user,
    cookie,
    client: request.agent(app.getHttpServer()).set('Cookie', cookie),
    remove: () => User.where({ id: user.id }).deleteAll(),
  };
}
