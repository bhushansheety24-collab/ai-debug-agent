import { Module } from '@nestjs/common';
import { DebugJobsModule } from './debug-jobs/debug-jobs.module.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [PrismaModule, DebugJobsModule],
  controllers: [HealthController],
})
export class AppModule {}
