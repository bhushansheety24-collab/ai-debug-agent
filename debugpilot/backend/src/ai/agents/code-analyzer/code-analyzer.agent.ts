import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { WorkspaceManager } from '../../../checkout/workspace.manager.js';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { OpenRouterService } from '../../services/openrouter.service.js';
import { createCodeAnalyzerGraph } from './code-analyzer.graph.js';
import { RelevantFilesService } from './relevant-files.service.js';

/**
 * Trying again cannot help, so BullMQ fails the analysis at once. The message
 * is safe to show to API clients.
 */
export class CodeAnalysisError extends UnrecoverableError {}

/** Stored JSON, so nothing about its form is taken for granted. */
const metadataSchema = z.object({
  languages: z
    .array(z.object({ name: z.string() }))
    .transform((languages) => languages.map(({ name }) => name))
    .catch([]),
  frameworks: z.array(z.string()).catch([]),
  sourceDirectories: z.array(z.string()).catch([]),
  testDirectories: z.array(z.string()).catch([]),
});

/**
 * Looks for code-level issues behind a job's error, in that job's workspace
 * only. Reads files, but never changes or runs them.
 */
@Injectable()
export class CodeAnalyzerAgent {
  private readonly logger = new Logger(CodeAnalyzerAgent.name);
  private readonly graph: ReturnType<typeof createCodeAnalyzerGraph>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceManager,
    relevantFiles: RelevantFilesService,
    openRouter: OpenRouterService,
  ) {
    this.graph = createCodeAnalyzerGraph(relevantFiles, openRouter);
  }

  /**
   * Analyses a job whose analysis was requested and stores the result on it.
   * Does nothing if none is due. Throws a CodeAnalysisError, or an AiError.
   */
  async run(debugJobId: string): Promise<void> {
    const startedAt = Date.now();
    // IN_PROGRESS is included so that a crashed worker's analysis is resumed.
    const job = await this.update(debugJobId, ['QUEUED', 'IN_PROGRESS'], {
      codeAnalysisStatus: 'IN_PROGRESS',
      codeAnalysisError: null,
    });
    if (!job) {
      this.logger.warn(`Job ${debugJobId}: no code analysis is due; skipped`);
      return;
    }
    const workspace =
      job.checkoutStatus === 'CHECKED_OUT'
        ? await this.workspaces.locate(job.id)
        : null;
    if (!workspace) {
      throw new CodeAnalysisError(
        'The workspace of this job no longer exists; submit the job again',
      );
    }

    const { analysis } = await this.graph.invoke({
      workspace,
      errorMessage: job.errorMessage,
      metadata: metadataSchema.parse(job.repositoryScan ?? {}),
    });
    if (!analysis) throw new Error('The graph ended without an analysis');

    const stored = await this.update(job.id, ['IN_PROGRESS'], {
      codeAnalysisStatus: 'COMPLETED',
      codeAnalysis: { ...analysis },
    });
    this.logger.log(
      `Job ${job.id}: code analysis ${stored ? 'completed' : 'discarded, the job changed meanwhile'} in ${Date.now() - startedAt}ms, ${analysis.relevantFiles.length} files, ${analysis.findings.length} findings`,
    );
  }

  /** Records a failed attempt. */
  async recordFailure(
    debugJobId: string,
    message: string,
    willRetry: boolean,
  ): Promise<void> {
    await this.update(debugJobId, ['QUEUED', 'IN_PROGRESS'], {
      codeAnalysisStatus: willRetry ? 'QUEUED' : 'FAILED',
      codeAnalysisError: willRetry ? null : message,
    });
  }

  /** Returns null, changing nothing, unless the analysis has a `from` status. */
  private update(
    id: string,
    from: DebugJob['codeAnalysisStatus'][],
    data: Partial<Omit<DebugJob, 'id'>>,
  ): Promise<DebugJob | null> {
    return this.prisma.db.orm.public.DebugJob.where({ id })
      .where((j) => j.codeAnalysisStatus.in(from))
      .updateFirst(data);
  }
}
