import { Global, Module } from '@nestjs/common';
import { StepObserver } from '../ai/agents/shared/step-observer.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AgentQueuesModule } from './agent-queues.module.js';
import { PipelineController } from './pipeline.controller.js';
import { PipelineService } from './pipeline.service.js';

/** For the worker process, where it is told about completed steps. */
@Global()
@Module({
  imports: [PrismaModule, AgentQueuesModule],
  providers: [
    PipelineService,
    { provide: StepObserver, useExisting: PipelineService },
  ],
  exports: [StepObserver],
})
export class PipelineModule {}

/** For the API process: starts all steps of a job. */
@Module({
  imports: [PrismaModule, AgentQueuesModule],
  controllers: [PipelineController],
  providers: [PipelineService],
})
export class PipelineApiModule {}
