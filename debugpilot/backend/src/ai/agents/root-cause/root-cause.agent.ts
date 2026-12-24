import { Injectable } from '@nestjs/common';
import { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { OpenRouterService } from '../../services/openrouter.service.js';
import type { CodeAnalysis } from '../code-analyzer/code-analysis.schema.js';
import { RelevantFilesService } from '../code-analyzer/relevant-files.service.js';
import type { ErrorAnalysis } from '../error-analyzer/error-analysis.schema.js';
import {
  AnalysisAgent,
  AnalysisError,
  type RepositoryMetadata,
} from '../shared/analysis-agent.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { createRootCauseGraph } from './root-cause.graph.js';
import type { RootCauseAnalysis } from './root-cause.schema.js';

/**
 * Combines the results of the Error Analyzer and the Code Analyzer into one
 * diagnosis, checked against the code in the job's workspace.
 */
@Injectable()
export class RootCauseAgent extends AnalysisAgent {
  private readonly graph: ReturnType<typeof createRootCauseGraph>;

  constructor(
    prisma: PrismaService,
    private readonly workspaces: WorkspaceManager,
    relevantFiles: RelevantFilesService,
    openRouter: OpenRouterService,
  ) {
    super(new AnalysisStore(prisma, 'rootCauseAnalysis'));
    this.graph = createRootCauseGraph(relevantFiles, openRouter);
  }

  protected async analyze(
    job: DebugJob,
    metadata: RepositoryMetadata,
  ): Promise<RootCauseAnalysis> {
    // The API checked this too, but either may have been restarted since.
    if (!job.errorAnalysis || !job.codeAnalysis) {
      throw new AnalysisError(
        'The error analysis and the code analysis must be completed first',
      );
    }
    const workspace = await this.workspaces.locate(job.id);
    if (!workspace) {
      throw new AnalysisError(
        'The workspace of this job no longer exists; submit the job again',
      );
    }
    const { analysis } = await this.graph.invoke({
      workspace,
      errorMessage: job.errorMessage,
      metadata,
      // Written only by the agents, after validation.
      errorAnalysis: job.errorAnalysis as unknown as ErrorAnalysis,
      codeAnalysis: job.codeAnalysis as unknown as CodeAnalysis,
    });
    if (!analysis) throw new Error('The graph ended without an analysis');
    return analysis;
  }
}
