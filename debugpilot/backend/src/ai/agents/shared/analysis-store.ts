import type { DebugJob } from '../../../debug-jobs/debug-job-status.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';

export type AnalysisStatus = DebugJob['codeAnalysisStatus'];
/** The column of the result. `<kind>Status` and `<kind>Error` belong to it. */
export type AnalysisKind =
  | 'codeAnalysis'
  | 'errorAnalysis'
  | 'rootCauseAnalysis'
  | 'fixProposal'
  | 'testRun';

export interface AnalysisState {
  status: AnalysisStatus;
  /** Why the analysis failed. Safe to show to API clients. */
  error: string | null;
  /** As validated by the agent. Null unless the status is COMPLETED. */
  result: unknown;
}

/** Reads and writes the columns of one agent on the debugging jobs. */
export class AnalysisStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kind: AnalysisKind,
  ) {}

  findJob(id: string): Promise<DebugJob | null> {
    return this.prisma.db.orm.public.DebugJob.where({ id }).first();
  }

  stateOf(job: DebugJob): AnalysisState {
    return {
      status: job[`${this.kind}Status`],
      error: job[`${this.kind}Error`],
      result: job[this.kind],
    };
  }

  set(id: string, state: AnalysisState): Promise<DebugJob | null> {
    return this.prisma.db.orm.public.DebugJob.where({ id }).updateFirst(
      this.columns(state),
    );
  }

  /** Returns null, changing nothing, if no analysis is due. */
  start(id: string): Promise<DebugJob | null> {
    // IN_PROGRESS is included so that a crashed worker's analysis is resumed.
    return this.change(id, ['QUEUED', 'IN_PROGRESS'], {
      status: 'IN_PROGRESS',
      error: null,
    });
  }

  /** Returns false, storing nothing, if the job was changed meanwhile. */
  async complete(id: string, result: object): Promise<boolean> {
    const job = await this.change(id, ['IN_PROGRESS'], {
      status: 'COMPLETED',
      result: { ...result },
    });
    return job !== null;
  }

  async fail(id: string, message: string, willRetry: boolean): Promise<void> {
    await this.change(id, ['QUEUED', 'IN_PROGRESS'], {
      status: willRetry ? 'QUEUED' : 'FAILED',
      error: willRetry ? null : message,
    });
  }

  private change(
    id: string,
    from: AnalysisStatus[],
    state: Partial<AnalysisState>,
  ): Promise<DebugJob | null> {
    return this.prisma.db.orm.public.DebugJob.where({ id })
      .where((j) => j[`${this.kind}Status`].in(from))
      .updateFirst(this.columns(state));
  }

  private columns(state: Partial<AnalysisState>): Partial<DebugJob> {
    return {
      ...(state.status && { [`${this.kind}Status`]: state.status }),
      ...(state.error !== undefined && { [`${this.kind}Error`]: state.error }),
      ...(state.result !== undefined && { [this.kind]: state.result }),
    };
  }
}
