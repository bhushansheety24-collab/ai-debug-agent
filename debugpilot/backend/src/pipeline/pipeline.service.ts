import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CodeAnalysisQueue } from '../ai/agents/code-analyzer/code-analysis.queue.js';
import { ErrorAnalysisQueue } from '../ai/agents/error-analyzer/error-analysis.queue.js';
import { FixQueue } from '../ai/agents/fix/fix.queue.js';
import { RootCauseQueue } from '../ai/agents/root-cause/root-cause.queue.js';
import {
  AnalysisStore,
  type AnalysisKind,
  type AnalysisStatus,
} from '../ai/agents/shared/analysis-store.js';
import type { AnalysisQueue } from '../ai/agents/shared/analysis.queue.js';
import { StepObserver } from '../ai/agents/shared/step-observer.js';
import { TestRunQueue } from '../ai/agents/test-run/test-run.queue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextSteps } from './next-steps.js';

/**
 * Runs the steps of a job one after the other, up to the review by a person. Only
 * for jobs with `autoRun`; the steps of others are started one by one.
 */
@Injectable()
export class PipelineService extends StepObserver {
  private readonly logger = new Logger(PipelineService.name);
  private readonly queues: Record<AnalysisKind, AnalysisQueue>;

  constructor(
    private readonly prisma: PrismaService,
    errorAnalysis: ErrorAnalysisQueue,
    codeAnalysis: CodeAnalysisQueue,
    rootCauseAnalysis: RootCauseQueue,
    fixProposal: FixQueue,
    testRun: TestRunQueue,
  ) {
    super();
    this.queues = {
      errorAnalysis,
      codeAnalysis,
      rootCauseAnalysis,
      fixProposal,
      testRun,
    };
  }

  /** Runs all remaining steps, and those that failed again. */
  async run(debugJobId: string): Promise<{ started: AnalysisKind[] }> {
    const { DebugJob } = this.prisma.db.orm.public;
    const job = await DebugJob.where({ id: debugJobId }).first();
    if (!job) throw new NotFoundException(`Debug job ${debugJobId} not found`);
    if (job.checkoutStatus === 'FAILED') {
      throw new ConflictException(
        'The repository could not be checked out; submit the job again',
      );
    }
    if (job.checkoutStatus === 'CHECKED_OUT' && !job.workspacePath) {
      throw new ConflictException(
        'The workspace of this job has expired; submit the job again',
      );
    }
    await DebugJob.where({ id: debugJobId }).updateFirst({ autoRun: true });
    return {
      started: await this.advance(debugJobId, ['NOT_STARTED', 'FAILED']),
    };
  }

  /** Starts what the completed step made possible. A failed step ends the run. */
  async completed(debugJobId: string): Promise<void> {
    try {
      await this.advance(debugJobId, ['NOT_STARTED']);
    } catch (error) {
      this.logger.error(`Job ${debugJobId}: could not continue`, error);
    }
  }

  private async advance(
    id: string,
    from: AnalysisStatus[],
  ): Promise<AnalysisKind[]> {
    const job = await this.prisma.db.orm.public.DebugJob.where({ id }).first();
    if (!job?.autoRun) return [];
    const started: AnalysisKind[] = [];
    for (const kind of nextSteps(job, from)) {
      const store = new AnalysisStore(this.prisma, kind);
      // Two steps can complete at once; only one of them starts the next.
      if (!(await store.enqueue(id, from))) continue;
      try {
        await this.queues[kind].add(id);
        started.push(kind);
      } catch (error) {
        this.logger.warn(`Job ${id}: ${kind} not enqueued: ${String(error)}`);
        await store.fail(
          id,
          'The job queue was unavailable; run it again',
          false,
        );
      }
    }
    return started;
  }
}
