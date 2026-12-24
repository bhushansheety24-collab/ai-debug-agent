import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module.js';
import { DebugJobsModule } from './debug-jobs/debug-jobs.module.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RepositoriesModule } from './repositories/repositories.module.js';

@Module({
  imports: [PrismaModule, RepositoriesModule, DebugJobsModule, AiModule],
  controllers: [HealthController],
})
export class AppModule {}
