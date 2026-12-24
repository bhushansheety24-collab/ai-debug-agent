import { Injectable } from '@nestjs/common';
import { AnalysisQueue } from '../shared/analysis.queue.js';
import { AnalysisWorker } from '../shared/analysis.worker.js';
import { TestAgent } from './test.agent.js';

export const TEST_RUN_QUEUE = 'test-run';

@Injectable()
export class TestRunQueue extends AnalysisQueue {
  constructor() {
    super(TEST_RUN_QUEUE);
  }
}

@Injectable()
export class TestRunWorker extends AnalysisWorker {
  constructor(agent: TestAgent) {
    super(TEST_RUN_QUEUE, agent);
  }
}
