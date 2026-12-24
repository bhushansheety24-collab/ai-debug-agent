import { Injectable } from '@nestjs/common';
import { AnalysisQueue } from '../shared/analysis.queue.js';
import { AnalysisWorker } from '../shared/analysis.worker.js';
import { FixAgent } from './fix.agent.js';

export const FIX_QUEUE = 'fix-proposal';

@Injectable()
export class FixQueue extends AnalysisQueue {
  constructor() {
    super(FIX_QUEUE);
  }
}

@Injectable()
export class FixWorker extends AnalysisWorker {
  constructor(agent: FixAgent) {
    super(FIX_QUEUE, agent);
  }
}
