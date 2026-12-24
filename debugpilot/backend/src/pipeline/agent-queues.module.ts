import { Module } from '@nestjs/common';
import { CodeAnalysisQueue } from '../ai/agents/code-analyzer/code-analysis.queue.js';
import { ErrorAnalysisQueue } from '../ai/agents/error-analyzer/error-analysis.queue.js';
import { FixQueue } from '../ai/agents/fix/fix.queue.js';
import { RootCauseQueue } from '../ai/agents/root-cause/root-cause.queue.js';
import { TestRunQueue } from '../ai/agents/test-run/test-run.queue.js';

const QUEUES = [
  ErrorAnalysisQueue,
  CodeAnalysisQueue,
  RootCauseQueue,
  FixQueue,
  TestRunQueue,
];

/** The sending ends of the agents' queues, once per process. */
@Module({ providers: QUEUES, exports: QUEUES })
export class AgentQueuesModule {}
