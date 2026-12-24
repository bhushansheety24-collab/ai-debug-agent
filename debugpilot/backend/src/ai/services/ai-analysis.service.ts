import { Injectable, Logger } from '@nestjs/common';
import { createDebuggingGraph } from '../graph/debugging.graph.js';
import type { AiAnalysis } from '../schemas/ai-analysis.schema.js';
import type { DebugInput } from '../schemas/debug-input.schema.js';
import { AiError } from '../types/ai-error.js';
import { OpenRouterService } from './openrouter.service.js';

@Injectable()
export class AiAnalysisService {
  private readonly logger = new Logger(AiAnalysisService.name);
  private readonly graph: ReturnType<typeof createDebuggingGraph>;

  constructor(openRouter: OpenRouterService) {
    this.graph = createDebuggingGraph(openRouter);
  }

  /** Runs the debugging graph. The input itself is never logged. */
  async analyze(input: DebugInput): Promise<AiAnalysis> {
    const startedAt = Date.now();
    try {
      const { analysis } = await this.graph.invoke({ input });
      if (!analysis) throw new Error('The graph ended without an analysis');
      this.logger.log(`Analysis completed in ${Date.now() - startedAt}ms`);
      return analysis;
    } catch (error) {
      const reason =
        error instanceof AiError
          ? `${error.reason}: ${error.detail ?? error.message}`
          : 'unexpected error';
      this.logger.error(
        `Analysis failed after ${Date.now() - startedAt}ms, ${reason}`,
      );
      throw error;
    }
  }
}
