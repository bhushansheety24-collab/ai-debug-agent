import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { API_PREFIX, configureApp } from './app.setup.js';

const app = await NestFactory.create(AppModule);
configureApp(app);

const port = process.env['PORT'] ?? 3000;
await app.listen(port);
new Logger('Bootstrap').log(
  `DebugPilot API listening on http://localhost:${port}/${API_PREFIX}`,
);
