import { Module } from '@nestjs/common';
import { CheckoutModule } from '../../../checkout/checkout.module.js';
import { AgentQueuesModule } from '../../../pipeline/agent-queues.module.js';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AiModule } from '../../ai.module.js';
import { CodeAnalyzerModule } from '../code-analyzer/code-analyzer.module.js';
import { FixAgent } from './fix.agent.js';
import { FixController } from './fix.controller.js';
import { FixWorker } from './fix.queue.js';
import { FixService } from './fix.service.js';

/** For the worker process, which owns the workspaces: runs the agent. */
@Module({
  imports: [PrismaModule, CheckoutModule, AiModule, CodeAnalyzerModule],
  providers: [FixWorker, FixAgent],
})
export class FixModule {}

/** For the API process: requests proposals and returns them. */
@Module({
  imports: [PrismaModule, AgentQueuesModule],
  controllers: [FixController],
  providers: [FixService],
})
export class FixApiModule {}
