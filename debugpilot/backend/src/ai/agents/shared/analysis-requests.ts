import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import type { AnalysisState, AnalysisStore } from './analysis-store.js';
import type { AnalysisQueue } from './analysis.queue.js';

export interface AnalysisResponse<T> {
  debugJobId: string;
  analysisStatus: AnalysisState['status'];
  /** Why the analysis failed. */
  error: string | null;
  /** Null unless the status is COMPLETED. */
  analysis: T | null;
}

export function toAnalysisResponse<T>(
  debugJobId: string,
  { status, error, result }: AnalysisState,
): AnalysisResponse<T> {
  return {
    debugJobId,
    analysisStatus: status,
    error,
    // Written only by the agent, after validation.
    analysis: result as T | null,
  };
}

/** Lets the API request an agent's analysis, which runs in the worker. */
export class AnalysisRequests {
  constructor(
    private readonly store: AnalysisStore,
    private readonly queue: AnalysisQueue,
  ) {}

  /**
   * Enqueues an analysis, unless one is already waiting or running. Results that
   * are based on the previous one are cleared. `check` may throw to refuse a job.
   */
  async request(
    debugJobId: string,
    check?: (job: DebugJob) => void,
  ): Promise<AnalysisState> {
    const job = await this.findJob(debugJobId);
    check?.(job);
    const previous = this.store.stateOf(job);
    const isPending =
      previous.status === 'QUEUED' || previous.status === 'IN_PROGRESS';
    if (!isPending) {
      if (this.store.hasBusyDependents(job)) {
        throw new ConflictException(
          'A later step is using the current result; wait until it has finished',
        );
      }
      // Stored first, because the worker acts only on QUEUED analyses.
      await this.store.enqueue(job.id, [previous.status]);
    }
    try {
      // Also when pending: brings back an entry lost with Redis data.
      await this.queue.add(job.id);
    } catch (error) {
      if (!isPending) await this.store.restore(job);
      throw error;
    }
    return isPending
      ? previous
      : { status: 'QUEUED', error: null, result: null };
  }

  async find(debugJobId: string): Promise<AnalysisState> {
    return this.store.stateOf(await this.findJob(debugJobId));
  }

  private async findJob(id: string): Promise<DebugJob> {
    const job = await this.store.findJob(id);
    if (!job) throw new NotFoundException(`Debug job ${id} not found`);
    return job;
  }
}
