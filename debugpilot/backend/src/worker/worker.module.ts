import { Module } from '@nestjs/common';
import { CodeAnalyzerModule } from '../ai/agents/code-analyzer/code-analyzer.module.js';
import { ErrorAnalyzerModule } from '../ai/agents/error-analyzer/error-analyzer.module.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DebugJobsWorker } from './debug-jobs.worker.js';

@Module({
  imports: [
    PrismaModule,
    CheckoutModule,
    CodeAnalyzerModule,
    ErrorAnalyzerModule,
  ],
  providers: [DebugJobsWorker],
})
export class WorkerModule {}
