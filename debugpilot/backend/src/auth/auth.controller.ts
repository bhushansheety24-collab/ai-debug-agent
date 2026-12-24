import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { LoginDto, RegisterDto } from './auth.dto.js';
import { Public, SESSION_COOKIE, sessionToken } from './auth.guard.js';
import { AuthService, SESSION_MS, type PublicUser } from './auth.service.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Who is logged in, if anyone, and whether an account can be created. */
  @Get('session')
  async session(
    @Req() request: Request,
  ): Promise<{ user: PublicUser | null; canRegister: boolean }> {
    const token = sessionToken(request);
    return {
      user: token ? await this.auth.findUser(token) : null,
      canRegister: await this.auth.canRegister(),
    };
  }

  /** Creates an account and logs in. */
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicUser> {
    return this.logIn(await this.auth.register(dto), request, response);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicUser> {
    const user = await this.auth.login(dto, request.ip ?? '');
    return this.logIn(user, request, response);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const token = sessionToken(request);
    if (token) await this.auth.endSession(token);
    response.clearCookie(SESSION_COOKIE, cookieOptions(request));
  }

  private async logIn(
    user: PublicUser,
    request: Request,
    response: Response,
  ): Promise<PublicUser> {
    response.cookie(SESSION_COOKIE, await this.auth.createSession(user.id), {
      ...cookieOptions(request),
      maxAge: SESSION_MS,
    });
    return user;
  }
}

function cookieOptions({ secure }: Request) {
  // `secure` is also true behind a proxy that receives HTTPS.
  return { httpOnly: true, sameSite: 'strict', secure, path: '/' } as const;
}
