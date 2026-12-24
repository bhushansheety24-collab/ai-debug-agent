import { useState, type ReactNode } from 'react'
import {
  api,
  type CodeAnalysis,
  type Diagnosis,
  type ErrorAnalysis,
  type Fix,
  type Job,
  type PullRequest,
  type Review,
  type StepKind,
  type StepStatus,
  type TestResult,
  type TestRun,
} from '../api.ts'
import { DiffView } from '../diff-view.tsx'
import { useAction, useQuery, useTitle } from '../hooks.ts'
import {
  checkoutStatus,
  formatDate,
  isActive,
  percent,
  shortSha,
  STEPS,
  summarize,
  type Tone,
} from '../job-state.ts'
import {
  Badge,
  Button,
  ErrorNotice,
  Field,
  INPUT,
  Loading,
  Notice,
  Place,
  SeverityBadge,
} from '../ui.tsx'

export function JobPage({ id }: { id: string }) {
  const jobQuery = useQuery(
    `job ${id}`,
    () => api.job(id),
    // Slower when idle, to notice what others do.
    (data) => (!data || isActive(data) ? 2_000 : 15_000),
  )
  const job = jobQuery.data
  const statuses = job
    ? STEPS.map(({ kind }) => job[`${kind}Status`]).join(' ')
    : 'loading'
  const repository = useQuery(`repository of ${job?.repositoryId}`, () =>
    job ? api.repository(job.repositoryId) : Promise.resolve(undefined),
  )
  // The results only change together with a status.
  const details = useQuery(`details ${id} ${statuses}`, async () => {
    const [error, code, review, pullRequests] = await Promise.all([
      api.errorAnalysis(id),
      api.codeAnalysis(id),
      api.review(id),
      api.pullRequests(id),
    ])
    return { error: error.analysis, code, review, pullRequests }
  })
  const start = useAction()
  const headline = job?.errorMessage.trim().split('\n')[0] ?? 'Job'
  useTitle(headline)

  if (!job) {
    return jobQuery.error ? <ErrorNotice error={jobQuery.error} /> : <Loading />
  }

  const { label, tone } = summarize(job)
  const checkout = checkoutStatus(job)
  const active = isActive(job)
  const data = details.data
  const reload = () => {
    jobQuery.reload()
    details.reload()
  }
  const rerun = (action: () => Promise<unknown>) =>
    void start.run(async () => {
      await action()
      reload()
    })
  const canRunAll =
    checkout === 'COMPLETED' &&
    !active &&
    STEPS.some(
      ({ kind }) =>
        job[`${kind}Status`] !== 'COMPLETED' &&
        canStart(job, kind, data?.review),
    )
  const hasFailed = STEPS.some(({ kind }) => job[`${kind}Status`] === 'FAILED')

  return (
    <>
      <header>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-80">
            <h1 className="font-mono text-lg font-semibold wrap-anywhere">
              {headline}
            </h1>
            <p className="mt-2 text-sm text-muted wrap-anywhere">
              {repository.data
                ? `${repository.data.owner ? `${repository.data.owner}/` : ''}${repository.data.name}`
                : 'Repository'}{' '}
              at{' '}
              <span className="font-mono text-xs">
                {shortSha(job.checkedOutSha ?? job.commitSha)}
              </span>
              {' · '}
              {formatDate(job.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span role="status">
              <Badge tone={tone}>{label}</Badge>
            </span>
            {canRunAll && (
              <Button
                variant="primary"
                busy={start.busy}
                onClick={() => rerun(() => api.runAll(id))}
              >
                {hasFailed ? 'Try again and continue' : 'Run remaining steps'}
              </Button>
            )}
            {!active && data?.review.reviewStatus === 'PENDING' && (
              <Button
                variant="primary"
                onClick={() => scrollToSection('review')}
              >
                Go to your decision
              </Button>
            )}
            {!active && (
              <a
                href={`#/new?from=${id}`}
                className="inline-flex min-h-10 items-center text-sm text-accent underline"
              >
                Submit again
              </a>
            )}
          </div>
        </div>
        <div className="mt-4 space-y-3">
          <ErrorNotice error={start.error} />
          <ErrorNotice error={jobQuery.error ?? details.error} />
        </div>
        <details className="mt-4 text-sm">
          <summary className="py-1 text-muted">Full error message</summary>
          <Output text={job.errorMessage} />
        </details>
      </header>

      <div className="mt-8 gap-10 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
        <Outline job={job} review={data?.review} checkout={checkout} />
        <div className="space-y-4">
          <Section id="checkout" title="Checkout" status={checkout}>
            {checkout === 'COMPLETED' ? (
              <p className="text-sm text-muted">
                Commit <Code>{shortSha(job.checkedOutSha)}</Code> was downloaded
                and verified.
              </p>
            ) : (
              checkout === 'FAILED' && (
                <Notice tone="bad">
                  {job.checkoutError ?? 'The checkout did not finish.'}
                </Notice>
              )
            )}
          </Section>
          {STEPS.map(({ kind, title }) => {
            const status = job[`${kind}Status`]
            return (
              <Section
                key={kind}
                id={kind}
                title={title}
                status={status}
                action={
                  canStart(job, kind, data?.review) ? (
                    <Button
                      disabled={start.busy}
                      onClick={() => rerun(() => api.runStep(id, kind))}
                      aria-label={`${status === 'NOT_STARTED' ? 'Run' : 'Run again'}: ${title}`}
                    >
                      {status === 'NOT_STARTED' ? 'Run' : 'Run again'}
                    </Button>
                  ) : null
                }
              >
                {status === 'FAILED' && (
                  <Notice tone="bad">{job[`${kind}Error`]}</Notice>
                )}
                {status === 'COMPLETED' && data && (
                  <Result
                    kind={kind}
                    error={data.error}
                    code={data.code}
                    review={data.review}
                  />
                )}
              </Section>
            )
          })}
          {data && !active && (
            <Decide
              key={data.review.fixId}
              jobId={id}
              review={data.review}
              pullRequests={data.pullRequests}
              onChanged={reload}
            />
          )}
        </div>
      </div>
    </>
  )
}

function scrollToSection(id: string): void {
  document.getElementById(id)?.scrollIntoView({ block: 'start' })
}

/** The same rules as the server's, which has the last word. */
function canStart(job: Job, kind: StepKind, review?: Review): boolean {
  if (isActive(job) || checkoutStatus(job) !== 'COMPLETED') return false
  const isDone = (other: StepKind) => job[`${other}Status`] === 'COMPLETED'
  switch (kind) {
    case 'rootCauseAnalysis':
      return isDone('errorAnalysis') && isDone('codeAnalysis')
    case 'fixProposal':
      return isDone('rootCauseAnalysis') && !!review?.diagnosis?.rootCause
    case 'testRun':
      return isDone('fixProposal') && !!review?.fixId
    default:
      return true
  }
}

const STATUS: Record<StepStatus, { label: string; tone: Tone }> = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  QUEUED: { label: 'Waiting', tone: 'busy' },
  IN_PROGRESS: { label: 'Running', tone: 'busy' },
  COMPLETED: { label: 'Done', tone: 'good' },
  FAILED: { label: 'Failed', tone: 'bad' },
}

const REVIEW: Record<Review['reviewStatus'], { label: string; tone: Tone }> = {
  NOT_READY: { label: 'Not ready', tone: 'neutral' },
  PENDING: { label: 'Your decision', tone: 'warn' },
  APPROVED: { label: 'Approved', tone: 'good' },
  REJECTED: { label: 'Rejected', tone: 'bad' },
}

function Outline({
  job,
  review,
  checkout,
}: {
  job: Job
  review: Review | undefined
  checkout: StepStatus
}) {
  const items = [
    { id: 'checkout', title: 'Checkout', ...STATUS[checkout] },
    ...STEPS.map(({ kind, title }) => ({
      id: kind,
      title,
      ...STATUS[job[`${kind}Status`]],
    })),
    {
      id: 'review',
      title: 'Review',
      ...REVIEW[review?.reviewStatus ?? 'NOT_READY'],
    },
  ]
  return (
    <nav aria-label="Steps" className="hidden lg:block">
      <ol className="sticky top-6 border-l border-line">
        {items.map(({ id, title, label, tone }) => (
          <li key={id}>
            <button
              type="button"
              className="flex w-full flex-col items-start gap-1 py-2 pl-4 text-left text-sm hover:text-accent"
              onClick={() => scrollToSection(id)}
            >
              <span className="font-medium">{title}</span>
              <Badge tone={tone}>{label}</Badge>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

function Section({
  id,
  title,
  status,
  badge = status && STATUS[status],
  action,
  children,
}: {
  id: string
  title: string
  status?: StepStatus
  badge?: { label: string; tone: Tone }
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="scroll-mt-6 rounded-lg border border-line bg-surface px-4 py-4 sm:px-6"
    >
      <div className="flex min-h-10 flex-wrap items-center gap-3">
        <h2 id={`${id}-title`} className="font-semibold">
          {title}
        </h2>
        {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
        <div className="ml-auto">{action}</div>
      </div>
      <div className="mt-3 space-y-4 empty:hidden">{children}</div>
    </section>
  )
}

function Result({
  kind,
  error,
  code,
  review,
}: {
  kind: StepKind
  error: ErrorAnalysis | null
  code: CodeAnalysis
  review: Review
}) {
  switch (kind) {
    case 'errorAnalysis':
      return error && <ErrorResult analysis={error} />
    case 'codeAnalysis':
      return <CodeResult analysis={code} />
    case 'rootCauseAnalysis':
      return (
        review.diagnosis && <DiagnosisResult diagnosis={review.diagnosis} />
      )
    case 'fixProposal':
      return review.fix && <FixResult fix={review.fix} />
    case 'testRun':
      return review.testRun ? (
        <TestsResult run={review.testRun} />
      ) : (
        <Notice tone="warn">These tests were for an earlier fix.</Notice>
      )
  }
}

function ErrorResult({ analysis }: { analysis: ErrorAnalysis }) {
  return (
    <>
      <p>{analysis.summary}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge value={analysis.severity} noun="severity" />
        <Badge tone="neutral">
          {analysis.errorType ?? analysis.category.replaceAll('_', ' ')}
        </Badge>
        <Place location={analysis.origin} />
      </div>
      <Causes title="Possible causes" causes={analysis.possibleCauses} />
      <Points title="What would help" items={analysis.missingInformation} />
    </>
  )
}

function CodeResult({ analysis }: { analysis: CodeAnalysis }) {
  return (
    <>
      <p>{analysis.summary}</p>
      {analysis.findings.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {analysis.findings.map((finding, index) => (
            <li key={index} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium">{finding.issue}</h3>
                <SeverityBadge value={finding.severity} noun="severity" />
              </div>
              <p className="text-sm">{finding.description}</p>
              <Place location={finding} />
            </li>
          ))}
        </ul>
      )}
      <details className="text-sm">
        <summary className="py-1 text-muted">
          Files read ({analysis.relevantFiles.length})
        </summary>
        <ul className="mt-2 space-y-1 font-mono text-xs wrap-anywhere">
          {analysis.relevantFiles.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      </details>
    </>
  )
}

function DiagnosisResult({ diagnosis }: { diagnosis: Diagnosis }) {
  return (
    <>
      {diagnosis.rootCause ? (
        <p className="text-lg leading-snug font-medium text-balance">
          {diagnosis.rootCause}
        </p>
      ) : (
        <Notice tone="warn">
          The code and the error do not show the cause, so no fix can be
          proposed. A longer stack trace may help.
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge value={diagnosis.severity} noun="severity" />
        <Badge tone="neutral">
          AI is {percent(diagnosis.confidence)} confident
        </Badge>
        <Place location={diagnosis.location} />
      </div>
      <p className="max-w-prose">{diagnosis.explanation}</p>
      {diagnosis.causalChain.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">From the cause to the error</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm marker:text-muted">
            {diagnosis.causalChain.map((step, index) => (
              <li key={index}>
                {step.description}{' '}
                <span className="block">
                  <Place location={step.location} />
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <Causes title="Other explanations" causes={diagnosis.alternativeCauses} />
    </>
  )
}

function FixResult({ fix }: { fix: Fix }) {
  return (
    <>
      <p className="max-w-prose">{fix.summary}</p>
      {fix.diff ? (
        <>
          <div className="flex flex-wrap gap-2">
            <SeverityBadge value={fix.risk} noun="risk" />
            <Badge tone="neutral">
              AI is {percent(fix.confidence)} confident
            </Badge>
          </div>
          <DiffView diff={fix.diff} />
        </>
      ) : (
        <Notice tone="warn">
          The agent proposes no code change. Read above what to do instead.
        </Notice>
      )}
      <Points title="Side effects" items={fix.sideEffects} />
      <Points title="How to check" items={fix.verificationSteps} />
    </>
  )
}

const VERDICTS: Record<
  TestRun['verdict'],
  { text: string; tone: 'good' | 'warn' | 'bad' }
> = {
  FIXED: {
    text: 'The tests failed before and pass with the fix.',
    tone: 'good',
  },
  NO_REGRESSION: {
    text: 'The tests pass with and without the fix. It breaks nothing they cover, but they do not show that it works.',
    tone: 'warn',
  },
  STILL_FAILING: {
    text: 'The tests fail with and without the fix.',
    tone: 'bad',
  },
  REGRESSION: {
    text: 'The tests passed before and fail with the fix.',
    tone: 'bad',
  },
}

function TestsResult({ run }: { run: TestRun }) {
  const { text, tone } = VERDICTS[run.verdict]
  return (
    <>
      <Notice tone={tone}>{text}</Notice>
      <p className="text-sm text-muted">
        <Code>{run.command}</Code> in an isolated container without network.
      </p>
      <TestOutput title="Without the fix" result={run.before} />
      <TestOutput title="With the fix" result={run.after} />
    </>
  )
}

function TestOutput({ title, result }: { title: string; result: TestResult }) {
  let outcome = result.passed
    ? 'passed'
    : `failed, exit code ${result.exitCode}`
  if (result.timedOut) outcome = 'ran out of time'
  return (
    <details className="text-sm">
      <summary className="py-1">
        {title}: {outcome}{' '}
        <span className="text-muted">
          in {(result.durationMs / 1000).toFixed(1)} s
        </span>
      </summary>
      <Output text={result.output || 'No output'} />
    </details>
  )
}

function Decide({
  jobId,
  review,
  pullRequests,
  onChanged,
}: {
  jobId: string
  review: Review
  pullRequests: PullRequest[]
  onChanged: () => void
}) {
  const { run, busy, error } = useAction()
  const [comment, setComment] = useState('')
  const [accepted, setAccepted] = useState(false)
  const { reviewStatus, warnings, blockers, fixId } = review
  const pullRequest = pullRequests.find((item) => item.fixId === fixId)
  const act = (action: () => Promise<unknown>) =>
    void run(async () => {
      try {
        await action()
      } finally {
        // Also after a refusal, which means that something has changed.
        onChanged()
      }
    })
  const decide = (decision: 'APPROVED' | 'REJECTED') =>
    act(async () => {
      if (!fixId) return
      await api.decide(jobId, {
        decision,
        fixId,
        comment: comment.trim() || undefined,
        acceptUnproven: accepted,
      })
      setComment('')
    })

  return (
    <Section id="review" title="Review" badge={REVIEW[reviewStatus]}>
      {reviewStatus === 'NOT_READY' && (
        <p className="text-sm text-muted">{blockers.join('. ')}.</p>
      )}
      {pullRequest ? (
        <Notice tone="good">
          <a
            href={pullRequest.url}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline"
          >
            Pull request #{pullRequest.number}
          </a>{' '}
          is open on GitHub. Merge it there when you are satisfied.
        </Notice>
      ) : (
        reviewStatus === 'APPROVED' && (
          <div className="space-y-3">
            <p className="text-sm">
              This creates a new branch with the approved change and opens a
              pull request on GitHub. Nothing is merged.
            </p>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => act(() => api.openPullRequest(jobId))}
            >
              Open pull request on GitHub
            </Button>
          </div>
        )
      )}
      {fixId && !pullRequest && (
        <div className="space-y-4">
          {reviewStatus !== 'APPROVED' && blockers.length === 0 && (
            <p className="text-sm">
              Read the change and the test results above, then decide.
            </p>
          )}
          {warnings.length > 0 && reviewStatus !== 'APPROVED' && (
            <Notice tone="warn">
              <p>{warnings.join('. ')}.</p>
              <label className="mt-2 flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(event) => setAccepted(event.target.checked)}
                  className="mt-0.5 size-4 accent-accent"
                />
                Approve it anyway
              </label>
            </Notice>
          )}
          <Field label="Comment (optional)">
            <textarea
              rows={2}
              maxLength={2000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              className={INPUT}
            />
          </Field>
          <div className="flex flex-wrap gap-3">
            {reviewStatus !== 'APPROVED' && (
              <Button
                variant="primary"
                disabled={
                  busy ||
                  blockers.length > 0 ||
                  (warnings.length > 0 && !accepted)
                }
                onClick={() => decide('APPROVED')}
              >
                Approve fix
              </Button>
            )}
            {reviewStatus !== 'REJECTED' && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => decide('REJECTED')}
              >
                {reviewStatus === 'APPROVED'
                  ? 'Withdraw approval'
                  : 'Reject fix'}
              </Button>
            )}
          </div>
        </div>
      )}
      <ErrorNotice error={error} />
      {review.history.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">Decisions</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {review.history.map((item) => (
              <li key={item.id}>
                {item.decision === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
                {item.reviewer ?? 'unknown'}, {formatDate(item.createdAt)}
                {item.fixId !== fixId && (
                  <span className="text-muted"> (an earlier fix)</span>
                )}
                {item.comment && (
                  <p className="whitespace-pre-wrap text-muted wrap-anywhere">
                    {item.comment}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}

function Causes({
  title,
  causes,
}: {
  title: string
  causes: { cause: string; confidence: number }[]
}) {
  if (causes.length === 0) return null
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {causes.map(({ cause, confidence }, index) => (
          <li key={index} className="flex gap-3">
            <span className="w-10 shrink-0 text-right text-muted tabular-nums">
              {percent(confidence)}
            </span>
            {cause}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm marker:text-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-xs wrap-anywhere">{children}</code>
}

function Output({ text }: { text: string }) {
  return (
    <pre
      tabIndex={0}
      className="mt-2 max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-xs leading-5"
    >
      {text}
    </pre>
  )
}
