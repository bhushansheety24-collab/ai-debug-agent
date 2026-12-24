import { ValidationPipe, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

export const API_PREFIX = 'api/v1';

/** App-wide settings shared by the server entry point and the e2e tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  // Believes a reverse proxy in the same network about the client and HTTPS.
  (app as NestExpressApplication).set(
    'trust proxy',
    'loopback, linklocal, uniquelocal',
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}
