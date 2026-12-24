import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { isUniqueViolation } from '../prisma/is-unique-violation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LoginDto, RegisterDto } from './auth.dto.js';
import { hashPassword, verifyPassword } from './password.js';

export const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** What clients may know about a user. */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

@Injectable()
export class AuthService {
  /** Failed logins by e-mail address and client. Lost on a restart. */
  private readonly failures = new Map<
    string,
    { count: number; since: number }
  >();
  private readonly unknownUserHash = hashPassword(
    randomBytes(16).toString('hex'),
  );

  constructor(private readonly prisma: PrismaService) {}

  /** The first account can always be created, others only if configured. */
  async canRegister(): Promise<boolean> {
    if (process.env['ALLOW_REGISTRATION'] === 'true') return true;
    return (await this.prisma.db.orm.public.User.first()) === null;
  }

  async register({ name, email, password }: RegisterDto): Promise<PublicUser> {
    if (!(await this.canRegister())) {
      throw new ForbiddenException('Registration is closed');
    }
    try {
      return toPublic(
        await this.prisma.db.orm.public.User.create({
          name: name.trim(),
          email,
          password: await hashPassword(password),
        }),
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException('This e-mail address already has an account');
    }
  }

  async login(
    { email, password }: LoginDto,
    client: string,
  ): Promise<PublicUser> {
    const key = `${client} ${email}`;
    const now = Date.now();
    for (const [other, { since }] of this.failures) {
      if (now - since > FAILURE_WINDOW_MS) this.failures.delete(other);
    }
    const failure = this.failures.get(key) ?? { count: 0, since: now };
    if (failure.count >= MAX_FAILURES) {
      throw new HttpException(
        'Too many failed logins; try again in 15 minutes',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // Counted before the slow check, so that parallel attempts count as well.
    failure.count++;
    this.failures.set(key, failure);

    const user = await this.prisma.db.orm.public.User.where({ email }).first();
    // Takes equally long for unknown addresses, so they cannot be told apart.
    const valid = await verifyPassword(
      password,
      user?.password ?? (await this.unknownUserHash),
    );
    if (!user || !valid) {
      throw new UnauthorizedException('Wrong e-mail address or password');
    }
    this.failures.delete(key);
    return toPublic(user);
  }

  /** Returns the secret for the client. The database only holds its hash. */
  async createSession(userId: string): Promise<string> {
    const { Session } = this.prisma.db.orm.public;
    await Session.where((s) => s.expiresAt.lt(new Date())).deleteAll();
    const token = randomBytes(32).toString('base64url');
    await Session.create({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_MS),
    });
    return token;
  }

  async findUser(token: string): Promise<PublicUser | null> {
    const { Session, User } = this.prisma.db.orm.public;
    const session = await Session.where({
      tokenHash: hashToken(token),
    }).first();
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    const user = await User.where({ id: session.userId }).first();
    return user && toPublic(user);
  }

  async endSession(token: string): Promise<void> {
    await this.prisma.db.orm.public.Session.where({
      tokenHash: hashToken(token),
    }).deleteAll();
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function toPublic({ id, name, email }: PublicUser): PublicUser {
  return { id, name, email };
}
