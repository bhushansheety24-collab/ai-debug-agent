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

/** What is based on the result of an analysis, and is outdated with it. */
const DEPENDENTS: Record<AnalysisKind, AnalysisKind[]> = {
  errorAnalysis: ['rootCauseAnalysis', 'fixProposal', 'testRun'],
  codeAnalysis: ['rootCauseAnalysis', 'fixProposal', 'testRun'],
  rootCauseAnalysis: ['fixProposal', 'testRun'],
  fixProposal: ['testRun'],
  testRun: [],
};
const NOT_STARTED = {
  status: 'NOT_STARTED',
  error: null,
  result: null,
} as const;
const QUEUED = { status: 'QUEUED', error: null, result: null } as const;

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

  stateOf(job: DebugJob, kind = this.kind): AnalysisState {
    return {
      status: job[`${kind}Status`],
      error: job[`${kind}Error`],
      result: job[kind],
    };
  }

  /** True while an analysis runs that uses the result of this one. */
  hasBusyDependents(job: DebugJob): boolean {
    return DEPENDENTS[this.kind].some((kind) =>
      ['QUEUED', 'IN_PROGRESS'].includes(job[`${kind}Status`]),
    );
  }

  /**
   * Marks the analysis as waiting and clears its result, together with all that is
   * based on it. Returns null, changing nothing, unless it is in a `from` status.
   */
  enqueue(id: string, from: AnalysisStatus[]): Promise<DebugJob | null> {
    return this.change(id, from, QUEUED, NOT_STARTED);
  }

  /** Undoes enqueue(). */
  async restore(job: DebugJob): Promise<void> {
    const columns: Partial<DebugJob> = {};
    for (const kind of [this.kind, ...DEPENDENTS[this.kind]]) {
      const { status, error, result } = this.stateOf(job, kind);
      Object.assign(columns, columnsOf(kind, { status, error, result }));
    }
    await this.prisma.db.orm.public.DebugJob.where({ id: job.id }).updateFirst(
      columns,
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
    dependents?: AnalysisState,
  ): Promise<DebugJob | null> {
    const columns = columnsOf(this.kind, state);
    if (dependents) {
      for (const kind of DEPENDENTS[this.kind]) {
        Object.assign(columns, columnsOf(kind, dependents));
      }
    }
    return this.prisma.db.orm.public.DebugJob.where({ id })
      .where((j) => j[`${this.kind}Status`].in(from))
      .updateFirst(columns);
  }
}

function columnsOf(
  kind: AnalysisKind,
  state: Partial<AnalysisState>,
): Partial<DebugJob> {
  return {
    ...(state.status && { [`${kind}Status`]: state.status }),
    ...(state.error !== undefined && { [`${kind}Error`]: state.error }),
    ...(state.result !== undefined && { [kind]: state.result }),
  };
}
