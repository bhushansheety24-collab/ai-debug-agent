import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DebugJobsController } from './debug-jobs.controller.js';
import { DebugJobsQueue } from './debug-jobs.queue.js';
import { DebugJobsService } from './debug-jobs.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [DebugJobsController],
  providers: [DebugJobsService, DebugJobsQueue],
})
export class DebugJobsModule {}
