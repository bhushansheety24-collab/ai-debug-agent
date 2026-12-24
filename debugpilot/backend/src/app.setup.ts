import { ValidationPipe, type INestApplication } from '@nestjs/common';

export const API_PREFIX = 'api/v1';

/** App-wide settings shared by the server entry point and the e2e tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}
