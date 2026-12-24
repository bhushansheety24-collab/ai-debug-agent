import {
  createParamDecorator,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService, type PublicUser } from './auth.service.js';

export const SESSION_COOKIE = 'debugpilot_session';
const PUBLIC = 'debugpilot:public';

/** Marks an endpoint that needs no login. */
export const Public = () => SetMetadata(PUBLIC, true);

type AuthenticatedRequest = Request & { user?: PublicUser };

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);

export function sessionToken(request: Request): string | null {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === SESSION_COOKIE && value) return value;
  }
  return null;
}

/** Applies to every endpoint, so that a new one cannot be left open. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    assertSameOrigin(request);
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;
    const token = sessionToken(request);
    const user = token && (await this.auth.findUser(token));
    if (!user) throw new UnauthorizedException('Log in first');
    request.user = user;
    return true;
  }
}

/** Refuses changes that another website asks a logged-in browser to make. */
function assertSameOrigin({ method, headers }: Request): void {
  const { origin, host } = headers;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method) || origin === undefined) {
    return;
  }
  if (!URL.canParse(origin) || new URL(origin).host !== host) {
    throw new ForbiddenException('Requests from other websites are refused');
  }
}
