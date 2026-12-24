export interface User {
  id: string
  name: string
  email: string
}

export interface Repository {
  id: string
  owner: string | null
  name: string
  repositoryUrl: string
  defaultBranch: string | null
  createdAt: string
}

export type StepStatus =
  'NOT_STARTED' | 'QUEUED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'

export type StepKind =
  | 'errorAnalysis'
  | 'codeAnalysis'
  | 'rootCauseAnalysis'
  | 'fixProposal'
  | 'testRun'

export type Job = {
  id: string
  repositoryId: string
  errorMessage: string
  commitSha: string | null
  checkedOutSha: string | null
  checkoutStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'CHECKED_OUT' | 'FAILED'
  checkoutError: string | null
  autoRun: boolean
  status: string
  createdAt: string
} & Record<`${StepKind}Status`, StepStatus> &
  Record<`${StepKind}Error`, string | null>

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

export interface Location {
  filePath: string
  lineNumber: number | null
}

export interface ErrorAnalysis {
  errorType: string | null
  category: string
  summary: string
  severity: Severity
  confidence: number
  origin: Location | null
  possibleCauses: { cause: string; confidence: number }[]
  missingInformation: string[]
}

export interface Finding extends Location {
  issue: string
  description: string
  severity: Severity
  confidence: number
}

export interface CodeAnalysis {
  summary: string | null
  relevantFiles: string[]
  findings: Finding[]
}

export interface Diagnosis {
  rootCause: string | null
  explanation: string
  confidence: number
  severity: Severity
  location: Location | null
  causalChain: { description: string; location: Location | null }[]
  alternativeCauses: { cause: string; confidence: number }[]
}

export interface Fix {
  summary: string
  confidence: number
  risk: Severity
  edits: Location[]
  sideEffects: string[]
  verificationSteps: string[]
  diff: string
}

export interface TestResult {
  passed: boolean
  exitCode: number | null
  timedOut: boolean
  durationMs: number
  output: string
}

export interface TestRun {
  verdict: 'FIXED' | 'NO_REGRESSION' | 'STILL_FAILING' | 'REGRESSION'
  command: string
  before: TestResult
  after: TestResult
}

export type Decision = 'APPROVED' | 'REJECTED'

export interface Review {
  reviewStatus: 'NOT_READY' | 'PENDING' | Decision
  blockers: string[]
  warnings: string[]
  fixId: string | null
  diagnosis: Diagnosis | null
  fix: Fix | null
  testRun: TestRun | null
  history: {
    id: string
    fixId: string
    decision: Decision
    comment: string | null
    reviewer: string | null
    createdAt: string
  }[]
}

export interface PullRequest {
  id: string
  fixId: string
  number: number
  url: string
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Dispatched on `window` when the session has ended. */
export const LOGGED_OUT = 'debugpilot:logged-out'

async function send<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: object,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
  } catch {
    throw new ApiError(0, 'The server cannot be reached. Is the API running?')
  }
  if (response.ok) {
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  if (response.status === 401 && !path.startsWith('/auth/')) {
    window.dispatchEvent(new Event(LOGGED_OUT))
  }
  const error = (await response.json().catch(() => null)) as {
    message?: string | string[]
  } | null
  throw new ApiError(
    response.status,
    [error?.message ?? `The server responded with ${response.status}`]
      .flat()
      .join('; '),
  )
}

export const STEP_PATHS: Record<StepKind, string> = {
  errorAnalysis: 'error-analysis',
  codeAnalysis: 'code-analysis',
  rootCauseAnalysis: 'root-cause-analysis',
  fixProposal: 'fix-proposal',
  testRun: 'test-run',
}

export const api = {
  session: () =>
    send<{ user: User | null; canRegister: boolean }>('GET', '/auth/session'),
  login: (input: { email: string; password: string }) =>
    send<User>('POST', '/auth/login', input),
  register: (input: { name: string; email: string; password: string }) =>
    send<User>('POST', '/auth/register', input),
  logout: () => send<void>('POST', '/auth/logout'),

  repositories: () => send<Repository[]>('GET', '/repositories?limit=100'),
  repository: (id: string) => send<Repository>('GET', `/repositories/${id}`),
  addRepository: (repositoryUrl: string) =>
    send<Repository>('POST', '/repositories', { repositoryUrl }),
  deleteRepository: (id: string) => send<void>('DELETE', `/repositories/${id}`),
  latestCommit: (id: string) =>
    send<{ branch: string; sha: string }>(
      'GET',
      `/repositories/${id}/latest-commit`,
    ),

  jobs: (limit: number, offset: number) =>
    send<Job[]>('GET', `/debug/jobs?limit=${limit}&offset=${offset}`),
  job: (id: string) => send<Job>('GET', `/debug/jobs/${id}`),
  createJob: (input: {
    repositoryId: string
    errorMessage: string
    commitSha: string
    autoRun: boolean
  }) => send<{ id: string }>('POST', '/debug/jobs', input),
  runAll: (id: string) => send<object>('POST', `/debug/jobs/${id}/run`),
  runStep: (id: string, kind: StepKind) =>
    send<object>('POST', `/debug/jobs/${id}/${STEP_PATHS[kind]}`),

  errorAnalysis: (id: string) =>
    send<{ analysis: ErrorAnalysis | null }>(
      'GET',
      `/debug/jobs/${id}/error-analysis`,
    ),
  codeAnalysis: (id: string) =>
    send<CodeAnalysis>('GET', `/debug/jobs/${id}/code-analysis`),
  review: (id: string) => send<Review>('GET', `/debug/jobs/${id}/review`),
  decide: (
    id: string,
    input: {
      decision: Decision
      fixId: string
      comment?: string
      acceptUnproven?: boolean
    },
  ) => send<Review>('POST', `/debug/jobs/${id}/review`, input),
  pullRequests: (id: string) =>
    send<PullRequest[]>('GET', `/debug/jobs/${id}/pull-requests`),
  openPullRequest: (id: string) =>
    send<PullRequest>('POST', `/debug/jobs/${id}/pull-requests`),
}
