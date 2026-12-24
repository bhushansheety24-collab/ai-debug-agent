import { Injectable } from '@nestjs/common';
import { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { OpenRouterService } from '../../services/openrouter.service.js';
import type { CodeAnalysis } from '../code-analyzer/code-analysis.schema.js';
import { RelevantFilesService } from '../code-analyzer/relevant-files.service.js';
import { WorkspaceReader } from '../code-analyzer/workspace-reader.js';
import type { RootCauseAnalysis } from '../root-cause/root-cause.schema.js';
import {
  AnalysisAgent,
  AnalysisError,
  type RepositoryMetadata,
} from '../shared/analysis-agent.js';
import { AnalysisStore } from '../shared/analysis-store.js';
import { createFixGraph } from './fix.graph.js';
import type { FixProposal } from './fix.schema.js';

/**
 * Proposes a code change for a diagnosed root cause. Only stores the proposal:
 * the workspace and the repository stay as they are.
 */
@Injectable()
export class FixAgent extends AnalysisAgent {
  private readonly graph: ReturnType<typeof createFixGraph>;

  constructor(
    prisma: PrismaService,
    private readonly workspaces: WorkspaceManager,
    relevantFiles: RelevantFilesService,
    reader: WorkspaceReader,
    openRouter: OpenRouterService,
  ) {
    super(new AnalysisStore(prisma, 'fixProposal'));
    this.graph = createFixGraph(relevantFiles, reader, openRouter);
  }

  protected async analyze(
    job: DebugJob,
    metadata: RepositoryMetadata,
  ): Promise<FixProposal> {
    // Written only by the agents, after validation.
    const diagnosis =
      job.rootCauseAnalysis as unknown as RootCauseAnalysis | null;
    const codeAnalysis = job.codeAnalysis as unknown as CodeAnalysis | null;
    // The API checked this too, but the analysis may have been restarted since.
    if (!diagnosis?.rootCause) {
      throw new AnalysisError('The root cause must be known first');
    }
    const workspace = await this.workspaces.locate(job.id);
    if (!workspace) {
      throw new AnalysisError(
        'The workspace of this job no longer exists; submit the job again',
      );
    }
    const { proposal } = await this.graph.invoke({
      workspace,
      errorMessage: job.errorMessage,
      metadata,
      diagnosis,
      relevantPaths: codeAnalysis?.relevantFiles ?? [],
    });
    if (!proposal) throw new Error('The graph ended without a proposal');
    return proposal;
  }
}
