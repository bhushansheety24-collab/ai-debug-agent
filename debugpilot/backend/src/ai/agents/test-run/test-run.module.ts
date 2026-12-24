import { Module } from '@nestjs/common';
import { CheckoutModule } from '../../../checkout/checkout.module.js';
import { AgentQueuesModule } from '../../../pipeline/agent-queues.module.js';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { SandboxModule } from '../../../sandbox/sandbox.module.js';
import { CodeAnalyzerModule } from '../code-analyzer/code-analyzer.module.js';
import { TestRunController } from './test-run.controller.js';
import { TestRunWorker } from './test-run.queue.js';
import { TestRunService } from './test-run.service.js';
import { TestAgent } from './test.agent.js';

/** For the worker process, which owns the workspaces: runs the agent. */
@Module({
  imports: [PrismaModule, CheckoutModule, CodeAnalyzerModule, SandboxModule],
  providers: [TestRunWorker, TestAgent],
})
export class TestRunModule {}

/** For the API process: requests test runs and returns their results. */
@Module({
  imports: [PrismaModule, AgentQueuesModule],
  controllers: [TestRunController],
  providers: [TestRunService],
})
export class TestRunApiModule {}
