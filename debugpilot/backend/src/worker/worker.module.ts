import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DebugJobsWorker } from './debug-jobs.worker.js';

@Module({
  imports: [PrismaModule],
  providers: [DebugJobsWorker],
})
export class WorkerModule {}
