import type { FixProposal } from '../ai/agents/fix/fix.schema.js';
import type { RootCauseAnalysis } from '../ai/agents/root-cause/root-cause.schema.js';
import type {
  AnalysisKind,
  AnalysisStatus,
} from '../ai/agents/shared/analysis-store.js';
import type { DebugJob } from '../debug-jobs/debug-job-status.js';

/**
 * Returns the steps of a job that can start now: those in one of the `from`
 * statuses whose requirements are met. Reviewing and opening a pull request are
 * not among them, because only a person may do that.
 */
export function nextSteps(
  job: DebugJob,
  from: readonly AnalysisStatus[],
): AnalysisKind[] {
  if (job.checkoutStatus !== 'CHECKED_OUT') return [];
  const isDone = (kind: AnalysisKind) => job[`${kind}Status`] === 'COMPLETED';
  // Written only by the agents, after validation.
  const diagnosis =
    job.rootCauseAnalysis as unknown as RootCauseAnalysis | null;
  const fix = job.fixProposal as unknown as FixProposal | null;
  const ready: Record<AnalysisKind, boolean> = {
    errorAnalysis: true,
    codeAnalysis: true,
    rootCauseAnalysis: isDone('errorAnalysis') && isDone('codeAnalysis'),
    fixProposal: isDone('rootCauseAnalysis') && !!diagnosis?.rootCause,
    testRun: isDone('fixProposal') && !!fix?.edits.length,
  };
  return (Object.keys(ready) as AnalysisKind[]).filter(
    (kind) => ready[kind] && from.includes(job[`${kind}Status`]),
  );
}
