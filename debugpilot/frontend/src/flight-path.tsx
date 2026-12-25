import type { Job, Review, StepStatus } from './api.ts'
import { checkoutStatus } from './job-state.ts'

export type StopState = 'idle' | 'busy' | 'done' | 'failed' | 'you'

const STOPS = [
  { id: 'checkout', title: 'Checkout', x: 7, y: 42 },
  { id: 'errorAnalysis', title: 'Error', x: 24, y: 16 },
  { id: 'codeAnalysis', title: 'Code', x: 24, y: 68 },
  { id: 'rootCauseAnalysis', title: 'Root cause', x: 41, y: 42 },
  { id: 'fixProposal', title: 'Fix', x: 58, y: 42 },
  { id: 'testRun', title: 'Tests', x: 75, y: 42 },
  { id: 'review', title: 'You', x: 92, y: 42 },
] as const

/** Pairs of indexes. The two analyses run side by side. */
const LEGS = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
] as const

const STATE: Record<StepStatus, StopState> = {
  NOT_STARTED: 'idle',
  QUEUED: 'busy',
  IN_PROGRESS: 'busy',
  COMPLETED: 'done',
  FAILED: 'failed',
}

/** The state of every stop, in order. */
// oxlint-disable-next-line react/only-export-components
export function stopsOf(
  job: Job,
  reviewStatus?: Review['reviewStatus'],
): StopState[] {
  const you: Record<Review['reviewStatus'], StopState> = {
    NOT_READY: 'idle',
    PENDING: 'you',
    APPROVED: 'done',
    REJECTED: 'failed',
  }
  const opened = job.status === 'PR_CREATED' ? 'done' : 'idle'
  return [
    STATE[checkoutStatus(job)],
    STATE[job.errorAnalysisStatus],
    STATE[job.codeAnalysisStatus],
    STATE[job.rootCauseAnalysisStatus],
    STATE[job.fixProposalStatus],
    STATE[job.testRunStatus],
    reviewStatus ? you[reviewStatus] : opened,
  ]
}

const WORDS: Record<StopState, string> = {
  idle: 'not started',
  busy: 'running',
  done: 'done',
  failed: 'failed',
  you: 'your decision',
}

const DISC: Record<StopState, string> = {
  idle: 'border-band-raised bg-band text-band-muted',
  busy: 'border-band-accent bg-band text-band-accent',
  done: 'border-band-accent bg-band-accent text-band',
  failed: 'border-band-bad bg-band-bad text-band',
  you: 'border-signal bg-signal text-on-signal motion-safe:animate-beacon',
}

/** Curves between two stops, in percent of the box. */
function leg(from: number, to: number): string {
  const a = STOPS[from]!
  const b = STOPS[to]!
  const middle = (a.x + b.x) / 2
  return `M${a.x} ${a.y}C${middle} ${a.y} ${middle} ${b.y} ${b.x} ${b.y}`
}

/** The route of a job. Needs the dark band behind it. */
export function FlightPath({
  states,
  onSelect,
}: {
  states: StopState[]
  /** Without it, the route is only a picture. */
  onSelect?: (id: string) => void
}) {
  return (
    <div className="relative h-44">
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
      >
        {LEGS.map(([from, to]) => {
          const state = states[to]!
          return (
            <path
              key={`${from}-${to}`}
              d={leg(from, to)}
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeWidth={state === 'idle' ? 2 : 3}
              strokeDasharray={state === 'busy' ? '7 5' : undefined}
              className={
                state === 'idle'
                  ? 'stroke-band-raised'
                  : `stroke-band-accent ${state === 'busy' ? 'motion-safe:animate-flow' : ''}`
              }
            />
          )
        })}
      </svg>
      <ol>
        {STOPS.map(({ id, title, x, y }, index) => {
          const state = states[index]!
          const content = (
            <>
              <span
                className={`flex size-10 items-center justify-center rounded-full border-2 transition-colors duration-500 ${DISC[state]}`}
              >
                <Symbol state={state} />
              </span>
              <span
                className={`text-sm font-medium whitespace-nowrap ${state === 'idle' ? 'text-band-muted' : 'text-band-ink'}`}
              >
                {title}
                <span className="sr-only">, {WORDS[state]}</span>
              </span>
            </>
          )
          const className =
            'absolute flex -translate-x-1/2 -translate-y-5 flex-col items-center gap-1 rounded-md'
          return (
            <li key={id}>
              {onSelect ? (
                <button
                  type="button"
                  style={{ left: `${x}%`, top: `${y}%` }}
                  className={className}
                  onClick={() => onSelect(id)}
                >
                  {content}
                </button>
              ) : (
                <span
                  style={{ left: `${x}%`, top: `${y}%` }}
                  className={className}
                >
                  {content}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Symbol({ state }: { state: StopState }) {
  if (state === 'busy') {
    return (
      <span className="size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
    )
  }
  if (state === 'idle')
    return <span className="size-2 rounded-full bg-current" />
  const path = {
    done: 'm5 12.5 4.5 4.5L19 7.5',
    failed: 'm7 7 10 10M17 7 7 17',
    you: 'M12 6v7m0 4.5v.01',
  }[state]
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5 fill-none stroke-current stroke-3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  )
}

const DOT: Record<StopState, string> = {
  idle: 'fill-line',
  busy: 'fill-accent motion-safe:animate-scan',
  done: 'fill-accent',
  failed: 'fill-bad',
  you: 'fill-signal',
}

/** The same route in small, for lists. The words beside it say the same. */
export function MiniPath({ states }: { states: StopState[] }) {
  const at = (index: number) => {
    const { x, y } = STOPS[index]!
    return { x: x * 1.3, y: 4 + y * 0.3 }
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 130 34" className="h-8.5 w-32.5">
      {LEGS.map(([from, to]) => {
        const [a, b] = [at(from), at(to)]
        return (
          <path
            key={`${from}-${to}`}
            d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
            strokeWidth="2"
            className={states[to] === 'idle' ? 'stroke-line' : 'stroke-accent'}
          />
        )
      })}
      {states.map((state, index) => {
        const { x, y } = at(index)
        return (
          <circle key={index} cx={x} cy={y} r="4.5" className={DOT[state]} />
        )
      })}
    </svg>
  )
}
