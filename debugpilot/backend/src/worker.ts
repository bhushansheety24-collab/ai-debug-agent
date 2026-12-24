import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module.js';

// Background worker process. It serves no HTTP; run it next to the API.
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();
