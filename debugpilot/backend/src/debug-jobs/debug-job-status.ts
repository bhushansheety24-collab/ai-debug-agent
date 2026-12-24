import type { DatabaseClient } from '../prisma/db.js';

type DebugJobModel = DatabaseClient['orm']['public']['DebugJob'];
export type DebugJob = NonNullable<Awaited<ReturnType<DebugJobModel['first']>>>;
export type DebugJobStatus = DebugJob['status'];

export const DEBUG_JOB_STATUSES = [
  'PENDING',
  'QUEUED',
  'ANALYZING',
  'FIXING',
  'TESTING',
  'VERIFYING',
  'AWAITING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'APPLYING',
  'PR_CREATED',
  'FAILED',
  'CANCELLED',
  'COMPLETED',
] as const satisfies readonly DebugJobStatus[];

/** Keep in step with the `debug_jobs_unfinished_key` index in schema.prisma. */
export const FINISHED_STATUSES = [
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'REJECTED',
  'PR_CREATED',
] as const satisfies readonly DebugJobStatus[];
