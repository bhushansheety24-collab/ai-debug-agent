import { Module } from '@nestjs/common';
import { CheckoutModule } from '../../../checkout/checkout.module.js';
import { AgentQueuesModule } from '../../../pipeline/agent-queues.module.js';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AiModule } from '../../ai.module.js';
import { CodeAnalysisController } from './code-analysis.controller.js';
import { CodeAnalysisWorker } from './code-analysis.queue.js';
import { CodeAnalysisService } from './code-analysis.service.js';
import { CodeAnalyzerAgent } from './code-analyzer.agent.js';
import { RelevantFilesService } from './relevant-files.service.js';
import { WorkspaceReader } from './workspace-reader.js';

/** For the worker process, which owns the workspaces: runs the agent. */
@Module({
  imports: [PrismaModule, CheckoutModule, AiModule],
  providers: [
    CodeAnalysisWorker,
    CodeAnalyzerAgent,
    RelevantFilesService,
    WorkspaceReader,
  ],
  exports: [RelevantFilesService, WorkspaceReader],
})
export class CodeAnalyzerModule {}

/** For the API process: requests analyses and returns their results. */
@Module({
  imports: [PrismaModule, AgentQueuesModule],
  controllers: [CodeAnalysisController],
  providers: [CodeAnalysisService],
})
export class CodeAnalysisApiModule {}
