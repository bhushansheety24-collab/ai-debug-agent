import { useState } from 'react'
import { api, type Job } from '../api.ts'
import { useQuery, useTitle } from '../hooks.ts'
import {
  checkoutStatus,
  formatDate,
  isActive,
  shortSha,
  STEPS,
  summarize,
} from '../job-state.ts'
import { Badge, Button, ErrorNotice, LinkButton, Loading } from '../ui.tsx'

const PAGE_SIZE = 25

export function JobsPage() {
  useTitle('Jobs')
  const [offset, setOffset] = useState(0)
  // One more than shown tells whether there is another page.
  const jobs = useQuery(
    `jobs ${offset}`,
    () => api.jobs(PAGE_SIZE + 1, offset),
    (data) => (data?.some(isActive) ? 3_000 : 15_000),
  )
  const repositories = useQuery('repositories', api.repositories)
  const names = new Map(
    repositories.data?.map(({ id, owner, name }) => [
      id,
      owner ? `${owner}/${name}` : name,
    ]),
  )

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Jobs</h1>
        <LinkButton href="#/new">Debug an error</LinkButton>
      </div>
      <div className="mt-6 space-y-4">
        <ErrorNotice error={jobs.error} />
        {!jobs.data && !jobs.error && <Loading />}
        {jobs.data?.length === 0 && (
          <div className="rounded-lg border border-line bg-surface px-6 py-12">
            <h2 className="font-semibold">No jobs yet</h2>
            <p className="mt-2 max-w-prose text-muted">
              Give DebugPilot an error message and the GitHub repository it came
              from. It looks for the cause, proposes a fix and tests it.
            </p>
          </div>
        )}
        {!!jobs.data?.length && (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {jobs.data.slice(0, PAGE_SIZE).map((job) => (
              <JobRow
                key={job.id}
                job={job}
                repository={names.get(job.repositoryId)}
              />
            ))}
          </ul>
        )}
        {(offset > 0 || (jobs.data?.length ?? 0) > PAGE_SIZE) && (
          <div className="flex justify-between">
            <Button
              disabled={offset === 0}
              onClick={() => setOffset(offset - PAGE_SIZE)}
            >
              Newer
            </Button>
            <Button
              disabled={(jobs.data?.length ?? 0) <= PAGE_SIZE}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              Older
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

function JobRow({ job, repository }: { job: Job; repository?: string }) {
  const { label, tone } = summarize(job)
  return (
    <li>
      <a
        href={`#/jobs/${job.id}`}
        className="grid gap-x-6 gap-y-2 px-4 py-4 hover:bg-sunken focus-visible:-outline-offset-2 sm:grid-cols-[1fr_auto] sm:items-center"
      >
        <span className="min-w-0">
          <span className="block truncate font-mono text-sm font-medium">
            {job.errorMessage.trim().split('\n')[0]}
          </span>
          <span className="mt-1 block text-sm text-muted wrap-anywhere">
            {repository ?? 'Repository'} at{' '}
            <span className="font-mono text-xs">{shortSha(job.commitSha)}</span>
            {' · '}
            {formatDate(job.createdAt)}
          </span>
        </span>
        <span className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-2">
          <Badge tone={tone}>{label}</Badge>
          <Progress job={job} />
        </span>
      </a>
    </li>
  )
}

const BARS = {
  COMPLETED: 'bg-accent',
  FAILED: 'bg-bad',
  QUEUED: 'bg-muted',
  IN_PROGRESS: 'bg-muted',
  NOT_STARTED: 'bg-line',
}

/** Decorative: the badge beside it says the same in words. */
function Progress({ job }: { job: Job }) {
  const steps = [
    checkoutStatus(job),
    ...STEPS.map(({ kind }) => job[`${kind}Status`]),
  ]
  return (
    <span aria-hidden="true" className="flex gap-0.5">
      {steps.map((status, index) => (
        <span key={index} className={`h-1 w-4 rounded-full ${BARS[status]}`} />
      ))}
    </span>
  )
}
