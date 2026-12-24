import { Injectable } from '@nestjs/common';
import { AnalysisQueue } from '../shared/analysis.queue.js';
import { AnalysisWorker } from '../shared/analysis.worker.js';
import { ErrorAnalyzerAgent } from './error-analyzer.agent.js';

export const ERROR_ANALYSIS_QUEUE = 'error-analysis';

@Injectable()
export class ErrorAnalysisQueue extends AnalysisQueue {
  constructor() {
    super(ERROR_ANALYSIS_QUEUE);
  }
}

@Injectable()
export class ErrorAnalysisWorker extends AnalysisWorker {
  constructor(agent: ErrorAnalyzerAgent) {
    super(ERROR_ANALYSIS_QUEUE, agent);
  }
}
