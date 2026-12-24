import { Module } from '@nestjs/common';
import { CodeAnalysisApiModule } from './ai/agents/code-analyzer/code-analyzer.module.js';
import { ErrorAnalysisApiModule } from './ai/agents/error-analyzer/error-analyzer.module.js';
import { FixApiModule } from './ai/agents/fix/fix.module.js';
import { RootCauseApiModule } from './ai/agents/root-cause/root-cause.module.js';
import { TestRunApiModule } from './ai/agents/test-run/test-run.module.js';
import { AiModule } from './ai/ai.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DebugJobsModule } from './debug-jobs/debug-jobs.module.js';
import { HealthController } from './health/health.controller.js';
import { PipelineApiModule } from './pipeline/pipeline.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';
import { PullRequestsModule } from './pull-requests/pull-requests.module.js';
import { RepositoriesModule } from './repositories/repositories.module.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    RepositoriesModule,
    DebugJobsModule,
    AiModule,
    CodeAnalysisApiModule,
    ErrorAnalysisApiModule,
    RootCauseApiModule,
    FixApiModule,
    TestRunApiModule,
    PipelineApiModule,
    ReviewsModule,
    PullRequestsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
