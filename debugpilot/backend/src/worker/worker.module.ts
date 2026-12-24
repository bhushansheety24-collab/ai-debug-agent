import { Module } from '@nestjs/common';
import { CodeAnalyzerModule } from '../ai/agents/code-analyzer/code-analyzer.module.js';
import { ErrorAnalyzerModule } from '../ai/agents/error-analyzer/error-analyzer.module.js';
import { FixModule } from '../ai/agents/fix/fix.module.js';
import { RootCauseModule } from '../ai/agents/root-cause/root-cause.module.js';
import { TestRunModule } from '../ai/agents/test-run/test-run.module.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { PipelineModule } from '../pipeline/pipeline.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DebugJobsWorker } from './debug-jobs.worker.js';

@Module({
  imports: [
    PrismaModule,
    CheckoutModule,
    CodeAnalyzerModule,
    ErrorAnalyzerModule,
    RootCauseModule,
    FixModule,
    TestRunModule,
    PipelineModule,
  ],
  providers: [DebugJobsWorker],
})
export class WorkerModule {}
