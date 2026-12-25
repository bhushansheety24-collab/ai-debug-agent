import type { Job, StepKind, StepStatus } from './api.ts'

export const STEPS: { kind: StepKind; title: string }[] = [
  { kind: 'errorAnalysis', title: 'Error analysis' },
  { kind: 'codeAnalysis', title: 'Code analysis' },
  { kind: 'rootCauseAnalysis', title: 'Root cause' },
  { kind: 'fixProposal', title: 'Proposed fix' },
  { kind: 'testRun', title: 'Tests' },
]

export type Tone = 'neutral' | 'busy' | 'good' | 'warn' | 'bad' | 'you'

export function checkoutStatus(job: Job): StepStatus {
  if (job.checkoutStatus === 'CHECKED_OUT') return 'COMPLETED'
  if (job.status === 'FAILED' || job.status === 'CANCELLED') return 'FAILED'
  // A failed attempt is repeated until the job itself has failed.
  return job.checkoutStatus === 'NOT_STARTED' ? 'QUEUED' : 'IN_PROGRESS'
}

export const isBusy = (status: StepStatus) =>
  status === 'QUEUED' || status === 'IN_PROGRESS'

export function isActive(job: Job): boolean {
  return (
    isBusy(checkoutStatus(job)) ||
    STEPS.some(({ kind }) => isBusy(job[`${kind}Status`]))
  )
}

/** Sums a job up in a few words. */
export function summarize(job: Job): { label: string; tone: Tone } {
  const checkout = checkoutStatus(job)
  if (checkout === 'FAILED') return { label: 'Checkout failed', tone: 'bad' }
  if (checkout !== 'COMPLETED') return { label: 'Checking out', tone: 'busy' }
  const find = (matches: (status: StepStatus) => boolean) =>
    STEPS.find(({ kind }) => matches(job[`${kind}Status`]))
  const running = find(isBusy)
  if (running) return { label: `Running: ${running.title}`, tone: 'busy' }
  const failed = find((status) => status === 'FAILED')
  if (failed) return { label: `Failed: ${failed.title}`, tone: 'bad' }
  if (job.status === 'PR_CREATED') {
    return { label: 'Pull request opened', tone: 'good' }
  }
  if (job.testRunStatus === 'COMPLETED') {
    return { label: 'Fix tested', tone: 'good' }
  }
  const last = STEPS.findLast(
    ({ kind }) => job[`${kind}Status`] === 'COMPLETED',
  )
  return last
    ? { label: `Stopped after: ${last.title}`, tone: 'warn' }
    : { label: 'Ready to run', tone: 'neutral' }
}

const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
export const formatDate = (value: string) => date.format(new Date(value))
export const percent = (value: number) => `${Math.round(value * 100)}%`
export const shortSha = (sha: string | null) => sha?.slice(0, 7) ?? 'unknown'
