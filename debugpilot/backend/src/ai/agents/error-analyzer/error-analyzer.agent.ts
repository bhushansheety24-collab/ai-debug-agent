import { Injectable } from '@nestjs/common';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { OpenRouterService } from '../../services/openrouter.service.js';
import {
  AnalysisAgent,
  type RepositoryMetadata,
} from '../shared/analysis-agent.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import type { ErrorAnalysis } from './error-analysis.schema.js';
import { createErrorAnalyzerGraph } from './error-analyzer.graph.js';

/**
 * Explains a job's error from its message and stack trace. Does not read the
 * repository's files, so it needs no workspace.
 */
@Injectable()
export class ErrorAnalyzerAgent extends AnalysisAgent {
  private readonly graph: ReturnType<typeof createErrorAnalyzerGraph>;

  constructor(prisma: PrismaService, openRouter: OpenRouterService) {
    super(new AnalysisStore(prisma, 'errorAnalysis'));
    this.graph = createErrorAnalyzerGraph(openRouter);
  }

  protected async analyze(
    { errorMessage }: DebugJob,
    metadata: RepositoryMetadata,
  ): Promise<ErrorAnalysis> {
    const { analysis } = await this.graph.invoke({ errorMessage, metadata });
    if (!analysis) throw new Error('The graph ended without an analysis');
    return analysis;
  }
}
