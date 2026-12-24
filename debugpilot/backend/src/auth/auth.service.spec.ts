import { fakeModel } from '../../test/fake-model.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { hashPassword, verifyPassword } from './password.js';

function setup() {
  const User = fakeModel();
  const Session = fakeModel();
  const service = new AuthService({
    db: { orm: { public: { User, Session } } },
  } as never as PrismaService);
  return { User, Session, service };
}

describe('passwords', () => {
  it('stores salted hashes that only the password matches', async () => {
    const hash = await hashPassword('correct horse');
    expect(hash).not.toContain('correct');
    expect(hash).not.toBe(await hashPassword('correct horse'));
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('correct horsf', hash)).toBe(false);
    expect(await verifyPassword('x', 'not-a-real-hash')).toBe(false);
  });

  it('accepts the same letters typed as other characters', async () => {
    const hash = await hashPassword('caf\u00e9 caf\u00e9');
    expect(await verifyPassword('cafe\u0301 cafe\u0301', hash)).toBe(true);
  });
});

describe('AuthService', () => {
  const login = { email: 'ada@example.com', password: 'wrong password' };
  afterEach(() => vi.useRealTimers());

  it('stops guessing, for this client and address only', async () => {
    const { service, User } = setup();
    User.first.mockResolvedValue({
      ...login,
      id: '1',
      password: 'x$x$x$x$x$x',
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, () => service.login(login, 'client')),
    );
    expect(
      attempts.map((result) =>
        result.status === 'rejected' ? result.reason.status : 200,
      ),
    ).toEqual([...Array.from({ length: 10 }, () => 401), 429, 429]);
    await expect(service.login(login, 'other')).rejects.toMatchObject({
      status: 401,
    });
    vi.advanceTimersByTime(16 * 60_000);
    await expect(service.login(login, 'client')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('stores only a hash of the session, and ends it in time', async () => {
    const { service, User, Session } = setup();
    const token = await service.createSession('1');
    const row = Session.create.mock.calls[0]![0];
    expect(JSON.stringify(row)).not.toContain(token);
    User.first.mockResolvedValue({
      id: '1',
      name: 'A',
      email: 'e',
      password: 'h',
    });
    Session.first.mockResolvedValue(row);
    expect(await service.findUser(token)).toEqual({
      id: '1',
      name: 'A',
      email: 'e',
    });
    expect(Session.where).toHaveBeenLastCalledWith({
      tokenHash: row.tokenHash,
    });
    Session.first.mockResolvedValue({ ...row, expiresAt: new Date() });
    expect(await service.findUser(token)).toBeNull();
  });

  it('lets only the first person register by default', async () => {
    const { service, User } = setup();
    vi.stubEnv('ALLOW_REGISTRATION', '');
    User.first.mockResolvedValue(null);
    expect(await service.canRegister()).toBe(true);
    User.first.mockResolvedValue({ id: '1' });
    expect(await service.canRegister()).toBe(false);
    vi.unstubAllEnvs();
  });
});
