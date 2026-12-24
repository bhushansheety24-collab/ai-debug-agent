import { Injectable } from '@nestjs/common';
import { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { OpenRouterService } from '../../services/openrouter.service.js';
import {
  AnalysisAgent,
  AnalysisError,
  type RepositoryMetadata,
} from '../shared/analysis-agent.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import type { CodeAnalysis } from './code-analysis.schema.js';
import { createCodeAnalyzerGraph } from './code-analyzer.graph.js';
import { RelevantFilesService } from './relevant-files.service.js';

/**
 * Looks for code-level issues behind a job's error, in that job's workspace
 * only. Reads files, but never changes or runs them.
 */
@Injectable()
export class CodeAnalyzerAgent extends AnalysisAgent {
  private readonly graph: ReturnType<typeof createCodeAnalyzerGraph>;

  constructor(
    prisma: PrismaService,
    private readonly workspaces: WorkspaceManager,
    relevantFiles: RelevantFilesService,
    openRouter: OpenRouterService,
  ) {
    super(new AnalysisStore(prisma, 'codeAnalysis'));
    this.graph = createCodeAnalyzerGraph(relevantFiles, openRouter);
  }

  protected async analyze(
    job: DebugJob,
    metadata: RepositoryMetadata,
  ): Promise<CodeAnalysis> {
    const workspace =
      job.checkoutStatus === 'CHECKED_OUT'
        ? await this.workspaces.locate(job.id)
        : null;
    if (!workspace) {
      throw new AnalysisError(
        'The workspace of this job no longer exists; submit the job again',
      );
    }
    const { analysis } = await this.graph.invoke({
      workspace,
      errorMessage: job.errorMessage,
      metadata,
    });
    if (!analysis) throw new Error('The graph ended without an analysis');
    return analysis;
  }
}
