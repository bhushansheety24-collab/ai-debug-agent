import { Module } from '@nestjs/common';
import { CheckoutModule } from '../../../checkout/checkout.module.js';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AiModule } from '../../ai.module.js';
import { CodeAnalyzerModule } from '../code-analyzer/code-analyzer.module.js';
import { RootCauseAgent } from './root-cause.agent.js';
import { RootCauseController } from './root-cause.controller.js';
import { RootCauseQueue, RootCauseWorker } from './root-cause.queue.js';
import { RootCauseService } from './root-cause.service.js';

/** For the worker process, which owns the workspaces: runs the agent. */
@Module({
  imports: [PrismaModule, CheckoutModule, AiModule, CodeAnalyzerModule],
  providers: [RootCauseWorker, RootCauseAgent],
})
export class RootCauseModule {}

/** For the API process: requests analyses and returns their results. */
@Module({
  imports: [PrismaModule],
  controllers: [RootCauseController],
  providers: [RootCauseService, RootCauseQueue],
})
export class RootCauseApiModule {}
