import { Injectable } from '@nestjs/common';
import { AnalysisQueue } from '../shared/analysis.queue.js';
import { AnalysisWorker } from '../shared/analysis.worker.js';
import { CodeAnalyzerAgent } from './code-analyzer.agent.js';

export const CODE_ANALYSIS_QUEUE = 'code-analysis';

@Injectable()
export class CodeAnalysisQueue extends AnalysisQueue {
  constructor() {
    super(CODE_ANALYSIS_QUEUE);
  }
}

@Injectable()
export class CodeAnalysisWorker extends AnalysisWorker {
  constructor(agent: CodeAnalyzerAgent) {
    super(CODE_ANALYSIS_QUEUE, agent);
  }
}
