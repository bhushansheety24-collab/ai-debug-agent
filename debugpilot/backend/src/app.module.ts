import { Module } from '@nestjs/common';
import { CodeAnalysisApiModule } from './ai/agents/code-analyzer/code-analyzer.module.js';
import { ErrorAnalysisApiModule } from './ai/agents/error-analyzer/error-analyzer.module.js';
import { RootCauseApiModule } from './ai/agents/root-cause/root-cause.module.js';
import { AiModule } from './ai/ai.module.js';
import { DebugJobsModule } from './debug-jobs/debug-jobs.module.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RepositoriesModule } from './repositories/repositories.module.js';

@Module({
  imports: [
    PrismaModule,
    RepositoriesModule,
    DebugJobsModule,
    AiModule,
    CodeAnalysisApiModule,
    ErrorAnalysisApiModule,
    RootCauseApiModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
