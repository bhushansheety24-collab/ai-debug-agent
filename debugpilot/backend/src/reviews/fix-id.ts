import { createHash } from 'node:crypto';
import type { DebugJob } from '../debug-jobs/debug-job-status.js';
import type { FixProposal } from '../ai/agents/fix/fix.schema.js';

/**
 * Identifies the exact code change of a job's fix proposal on its exact commit.
 * Null if there is none. Whoever approves, tests or applies a fix compares it.
 */
export function fixIdOf(
  job: Pick<DebugJob, 'checkedOutSha' | 'fixProposal'>,
): string | null {
  // Written only by the Fix agent, after validation.
  const fix = job.fixProposal as unknown as FixProposal | null;
  if (!fix?.edits.length || !job.checkedOutSha) return null;
  // Arrays, because PostgreSQL does not keep the order of object keys.
  const change = [
    job.checkedOutSha,
    ...fix.edits.map((edit) => [
      edit.filePath,
      edit.startLine,
      edit.oldText,
      edit.newText,
    ]),
  ];
  return createHash('sha256').update(JSON.stringify(change)).digest('hex');
}
