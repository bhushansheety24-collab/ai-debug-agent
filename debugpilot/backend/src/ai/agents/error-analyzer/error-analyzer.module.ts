import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AiModule } from '../../ai.module.js';
import { ErrorAnalysisController } from './error-analysis.controller.js';
import {
  ErrorAnalysisQueue,
  ErrorAnalysisWorker,
} from './error-analysis.queue.js';
import { ErrorAnalysisService } from './error-analysis.service.js';
import { ErrorAnalyzerAgent } from './error-analyzer.agent.js';

/** For the worker process: runs the agent. */
@Module({
  imports: [PrismaModule, AiModule],
  providers: [ErrorAnalysisWorker, ErrorAnalyzerAgent],
})
export class ErrorAnalyzerModule {}

/** For the API process: requests analyses and returns their results. */
@Module({
  imports: [PrismaModule],
  controllers: [ErrorAnalysisController],
  providers: [ErrorAnalysisService, ErrorAnalysisQueue],
})
export class ErrorAnalysisApiModule {}
