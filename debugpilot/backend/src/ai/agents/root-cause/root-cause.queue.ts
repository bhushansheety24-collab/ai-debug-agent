import { Injectable } from '@nestjs/common';
import { AnalysisQueue } from '../shared/analysis.queue.js';
import { AnalysisWorker } from '../shared/analysis.worker.js';
import { RootCauseAgent } from './root-cause.agent.js';

export const ROOT_CAUSE_QUEUE = 'root-cause-analysis';

@Injectable()
export class RootCauseQueue extends AnalysisQueue {
  constructor() {
    super(ROOT_CAUSE_QUEUE);
  }
}

@Injectable()
export class RootCauseWorker extends AnalysisWorker {
  constructor(agent: RootCauseAgent) {
    super(ROOT_CAUSE_QUEUE, agent);
  }
}
