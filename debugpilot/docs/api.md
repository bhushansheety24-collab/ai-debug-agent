# API

[Back to the README](../../README.md)

The REST API that the web page uses.

## Endpoints

All paths start with `/api/v1`.

| Method and path                            | Purpose                                                 |
| ------------------------------------------ | ------------------------------------------------------- |
| `GET /health`                              | Service status                                          |
| `GET /auth/session`                        | Who is logged in, and whether an account can be created |
| `POST /auth/register`                      | Create an account and log in                            |
| `POST /auth/login`                         | Log in                                                  |
| `POST /auth/logout`                        | Log out                                                 |
| `POST /repositories`                       | Register a public GitHub repository                     |
| `GET /repositories`                        | List repositories                                       |
| `GET /repositories/:id`                    | Get one repository                                      |
| `GET /repositories/:id/latest-commit`      | Get the latest commit of the default branch             |
| `DELETE /repositories/:id`                 | Delete a repository and its jobs                        |
| `POST /debug/jobs`                         | Create and enqueue a job                                |
| `GET /debug/jobs`                          | List jobs                                               |
| `GET /debug/jobs/:id`                      | Get one job                                             |
| `PATCH /debug/jobs/:id/status`             | Set the status, e.g. `{ "status": "CANCELLED" }`        |
| `POST /debug/jobs/:id/run`                 | Run all remaining steps up to the review                |
| `POST /debug/jobs/:id/error-analysis`      | Start the Error Analyzer                                |
| `GET /debug/jobs/:id/error-analysis`       | Get its status and assessment                           |
| `POST /debug/jobs/:id/code-analysis`       | Start the Code Analyzer                                 |
| `GET /debug/jobs/:id/code-analysis`        | Get its status and findings                             |
| `POST /debug/jobs/:id/root-cause-analysis` | Start the Root Cause agent                              |
| `GET /debug/jobs/:id/root-cause-analysis`  | Get its status and diagnosis                            |
| `POST /debug/jobs/:id/fix-proposal`        | Start the Fix agent                                     |
| `GET /debug/jobs/:id/fix-proposal`         | Get its status and proposed change                      |
| `POST /debug/jobs/:id/test-run`            | Test the proposed fix in a sandbox                      |
| `GET /debug/jobs/:id/test-run`             | Get the status and result of the tests                  |
| `GET /debug/jobs/:id/review`               | Get everything needed to decide about the fix           |
| `POST /debug/jobs/:id/review`              | Approve or reject the fix                               |
| `POST /debug/jobs/:id/pull-requests`       | Open a GitHub pull request with the approved fix        |
| `GET /debug/jobs/:id/pull-requests`        | List the pull requests of the job                       |
| `POST /ai/analyze`                         | Analyse an error with AI                                |

Lists are newest first and take `?limit=` (1-100, default 50) and `?offset=`.
Invalid input gives `400` and an unknown ID `404`. Everything except `/health` and
`/auth` needs a login and otherwise gives `401`.

### Accounts

`POST /auth/register` takes `name`, `email` and a `password` of at least 10
characters. The first account can always be created; after that, registration is
closed unless `ALLOW_REGISTRATION=true`. `POST /auth/login` takes `email` and
`password`. Both respond with the user and set a session cookie that lasts 14 days.
`POST /auth/logout` ends the session on the server too.

- All users share all repositories and jobs. There are no roles.
- Passwords are stored as salted scrypt hashes and sessions as SHA-256 hashes.
- The cookie cannot be read by scripts and is sent only over HTTPS if the login came
  over HTTPS. Changes requested by other websites are refused.
- After 10 failed logins from one client for one address, more are refused for 15
  minutes. Each API process counts for itself.
- There is no password reset by e-mail.

### Run all steps

`POST /debug/jobs/:id/run` runs the error and code analysis, then the diagnosis, the
fix and its tests. Each step starts when the ones before it are done, in the worker.
It responds `202` with the steps that `started`. With `"autoRun": true` in
`POST /debug/jobs`, that happens by itself after the checkout.

The run ends before the review: approving and opening a pull request always need a
person. It also ends if a step fails, if no root cause is found, or if no code change
is proposed. Calling it again repeats the failed step and goes on from there.

Repeating a single step clears the later results that were based on it. While a later
step is running, that gives `409`.

### Repositories

`POST /repositories` takes `{ "repositoryUrl": "https://github.com/owner/name" }`.
Only that form is accepted, optionally ending in `.git` or `/`. It responds:

- `201` with the stored repository: ID, owner, name, canonical URL, default
  branch and visibility
- `200` if it was already registered, after refreshing its details
- `404` if it does not exist, or is private and not visible to DebugPilot
- `422` if it is private or GitHub blocks access to it
- `502` or `503` if GitHub is unreachable or its rate limit is reached

`DELETE` responds `204`, or `409` while the repository has unfinished jobs.

### Debugging jobs

`POST /debug/jobs` takes the UUID of an existing repository, the error message
(up to 20,000 characters) and a full or abbreviated commit SHA:

```json
{
  "repositoryId": "0b8f3f0e-6f0f-4c39-9d55-3a1c6a3f7f10",
  "errorMessage": "TypeError: Cannot read properties of undefined",
  "commitSha": "abc123"
}
```

It responds `201` with `{ "id": "...", "status": "QUEUED" }`. If an identical
job is still unfinished, it responds `200` with that job instead of creating
another.

A job also reports its checkout:

| Field                                      | Meaning                                                                                                         |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `commitSha`                                | The SHA as requested                                                                                            |
| `checkedOutSha`                            | The full SHA verified in the workspace                                                                          |
| `checkoutStatus`                           | `NOT_STARTED`, `IN_PROGRESS`, `CHECKED_OUT` or `FAILED`                                                         |
| `checkoutError`                            | Why the checkout failed                                                                                         |
| `workspaceFileCount`, `workspaceSizeBytes` | Size of the workspace                                                                                           |
| `repositoryScan`                           | Languages, frameworks, package managers, configuration files, source and test directories, dependency manifests |

Statuses: `PENDING`, `QUEUED`, `ANALYZING`, `FIXING`, `TESTING`, `VERIFYING`,
`AWAITING_APPROVAL`, `APPROVED`, `REJECTED`, `APPLYING`, `PR_CREATED`, `FAILED`,
`CANCELLED`, and temporarily `COMPLETED`.

`PATCH` accepts any of them and only records the status: it does not enqueue the
job again. A job cancelled before a worker reaches it is skipped. To re-run a
finished job, post it again.

### Error analysis

`POST /debug/jobs/:id/error-analysis` takes no body and responds `202` at once.
Poll the `GET` endpoint until `analysisStatus` is `COMPLETED` or `FAILED`:

```json
{
  "debugJobId": "01a2a888-b5c8-71ad-af2c-ef9ffe39644a",
  "analysisStatus": "COMPLETED",
  "error": null,
  "analysis": {
    "errorType": "TypeError",
    "category": "NULL_REFERENCE",
    "summary": "The code read the property name of a user that is undefined.",
    "severity": "HIGH",
    "confidence": 0.95,
    "origin": {
      "filePath": "/app/src/services/profile.js",
      "lineNumber": 6,
      "functionName": "getUserProfile",
      "isThirdParty": false
    },
    "possibleCauses": [
      { "cause": "No user has the requested ID.", "confidence": 0.8 }
    ],
    "missingInformation": ["The ID that was requested"],
    "stackFrames": []
  }
}
```

- `category`: `SYNTAX`, `TYPE`, `NULL_REFERENCE`, `INVALID_INPUT`, `DEPENDENCY`,
  `CONFIGURATION`, `DATABASE`, `NETWORK`, `AUTHORIZATION`, `RESOURCE_LIMIT`,
  `CONCURRENCY`, `ASSERTION` or `OTHER`.
- `origin` is the stack frame where the error arose, or `null`. Its path is the one
  in the error, not in the repository.
- `possibleCauses` are guesses from the error alone, most likely first.
- `stackFrames` are all frames found in the error, up to 50, in the same form as
  `origin`. The example leaves them out.

It works for every job, also without a workspace. Repeating the `POST` and
Redis outages are handled as for the code analysis below.

### Code analysis

`POST /debug/jobs/:id/code-analysis` takes no body. It responds `202` at once, and
the worker runs the analysis, which can take a few minutes with free models. Poll the `GET` endpoint
until `analysisStatus` is `COMPLETED` or `FAILED`:

```json
{
  "debugJobId": "01a2a888-b5c8-71ad-af2c-ef9ffe39644a",
  "analysisStatus": "COMPLETED",
  "error": null,
  "summary": "findUserById never finds a user, because it compares a number with a string.",
  "relevantFiles": ["src/services/profile.js", "src/db/users.js"],
  "findings": [
    {
      "filePath": "src/db/users.js",
      "lineNumber": 8,
      "issue": "Strict comparison of a number with a string",
      "description": "user.id is a number, but id comes from the URL and is a string.",
      "severity": "HIGH",
      "confidence": 0.95
    }
  ]
}
```

- `analysisStatus`: `NOT_STARTED`, `QUEUED`, `IN_PROGRESS`, `COMPLETED` or
  `FAILED`. `error` says why it failed.
- `severity`: `LOW`, `MEDIUM`, `HIGH` or `CRITICAL`. `confidence` is the model's
  own estimate from 0 to 1.
- `lineNumber` is `null` if the issue has no single line.
- `relevantFiles` are the files that were shown to the model.

Repeating the `POST` while an analysis is waiting or running changes nothing;
afterwards it starts a new one, which replaces the result. It responds `409` if
the job's commit is not checked out or its workspace has expired, and `503` if
Redis is unavailable. Jobs also report the status and error of
each agent, such as `codeAnalysisStatus` and `codeAnalysisError`.

### Root cause analysis

`POST /debug/jobs/:id/root-cause-analysis` needs a completed error analysis and
code analysis of the job, and responds `409` naming what is missing. Otherwise it
works like the other two. `analysis` in the response of the `GET` endpoint:

```json
{
  "rootCause": "User IDs from the URL are strings, but are compared with numbers.",
  "explanation": "findUserById uses ===, which is never true for 7 and \"7\".",
  "confidence": 0.95,
  "severity": "HIGH",
  "location": { "filePath": "src/db/users.js", "lineNumber": 8 },
  "causalChain": [
    {
      "description": "findUserById returns undefined for every user.",
      "location": { "filePath": "src/db/users.js", "lineNumber": 8 }
    },
    {
      "description": "getUserProfile reads name from undefined.",
      "location": { "filePath": "src/services/profile.js", "lineNumber": 6 }
    }
  ],
  "supportingFindings": [],
  "alternativeCauses": [
    { "cause": "The user was deleted.", "confidence": 0.05 }
  ]
}
```

- `rootCause` is `null` if the evidence does not show the cause. `explanation`
  then says what is missing.
- `location` is `null` if the cause is not in the code that the agent saw, for
  example in the configuration.
- `causalChain` leads from the root cause to the error.
- `supportingFindings` are findings of the code analysis, in the same form. The
  example leaves them out.

The diagnosis is not updated when another analysis is repeated. Repeat it too.

### Fix proposal

`POST /debug/jobs/:id/fix-proposal` needs a completed root cause analysis that
found a root cause, and responds `409` otherwise. It works like the other agents.
`analysis` in the response of the `GET` endpoint:

```json
{
  "summary": "Converts the ID from the URL to a number before comparing it.",
  "confidence": 0.9,
  "risk": "LOW",
  "edits": [
    {
      "filePath": "src/db/users.js",
      "startLine": 8,
      "oldText": "  return users.find((user) => user.id === id);",
      "newText": "  return users.find((user) => user.id === Number(id));"
    }
  ],
  "diff": "--- a/src/db/users.js\n+++ b/src/db/users.js\n@@ -5,7 +5,7 @@\n...",
  "sideEffects": ["IDs that are not numbers no longer match any user."],
  "verificationSteps": ["Request /users/7."]
}
```

- `diff` is a unified diff of all edits. Review it before you use it: it has not
  been run or tested. `git apply` accepts it, unless it shows a masked secret as
  `[REDACTED]`.
- `edits` is empty and `diff` is `""` if no code change helps, for example because
  the configuration is wrong. `summary` then says what to do.
- `risk` is the model's estimate that the change breaks something else.

The proposal is not updated when another analysis is repeated. Repeat it too.

### Test run

`POST /debug/jobs/:id/test-run` needs a completed fix proposal that changes code,
and responds `409` otherwise. It works like the agents, but uses no AI. `analysis`
in the response of the `GET` endpoint:

```json
{
  "fixId": "9f2c...",
  "verdict": "FIXED",
  "runtime": "Node.js",
  "directory": ".",
  "command": "npm test",
  "before": {
    "passed": false,
    "exitCode": 1,
    "timedOut": false,
    "durationMs": 1195,
    "output": "..."
  },
  "after": {
    "passed": true,
    "exitCode": 0,
    "timedOut": false,
    "durationMs": 1258,
    "output": "..."
  }
}
```

| `verdict`       | Without the fix | With the fix | Meaning                                                              |
| --------------- | --------------- | ------------ | -------------------------------------------------------------------- |
| `FIXED`         | fail            | pass         | The fix works, as far as the tests show                              |
| `NO_REGRESSION` | pass            | pass         | The tests do not cover the error, so they do not prove the fix       |
| `STILL_FAILING` | fail            | fail         | Compare both outputs; the tests may need something the sandbox lacks |
| `REGRESSION`    | pass            | fail         | The fix breaks something                                             |

`output` is the last part of what the tests printed, with secrets masked. The run
is `FAILED`, and `error` says why, if the project has no tests, its dependencies
cannot be installed or Docker is not available.

`fixId` identifies the tested fix. The result does not count for another one, so
repeat the test run after a new fix proposal.

### Review

Only a person can approve a fix: no agent and no part of the worker does.

`GET /debug/jobs/:id/review` shows what to decide about: `errorMessage`,
`commitSha`, `diagnosis`, `fix` with its diff, and `testRun`. In addition:

- `reviewStatus`: `NOT_READY` (it cannot be approved; `blockers` says why),
  `PENDING`, `APPROVED` or `REJECTED`.
- `warnings`: reasons to doubt the fix, for example that the tests passed without
  it too.
- `fixId`: identifies this exact change on this exact commit.
- `history`: all decisions about fixes of this job, the latest first.

`POST /debug/jobs/:id/review` records a decision and responds `201` with the same
data:

```json
{
  "decision": "APPROVED",
  "fixId": "<fixId from GET>",
  "comment": "Optional, up to 2,000 characters",
  "acceptUnproven": false
}
```

- `decision` is `APPROVED` or `REJECTED`. You can change it by posting again.
- A fix can be approved only after a test run. Unless the verdict is `FIXED`, that
  also needs `"acceptUnproven": true`. Rejecting is always possible.
- It responds `409` if one of these rules is broken, or if the fix has changed since
  you read it.

An approval is for one `fixId` and one test verdict. If the fix is proposed again
with another change, or its tests end differently, the approval no longer counts.
Every decision stores its `reviewer`. Approving changes no code. The `status` of the job has nothing to do with it:
setting that to `APPROVED` approves nothing.

### Pull request

`POST /debug/jobs/:id/pull-requests` takes no body. It opens a pull request with the
approved fix and responds `201`:

```json
{
  "id": "01a2a888-b5c8-71ad-af2c-ef9ffe39644a",
  "debugJobId": "01a2a888-b5c8-71ad-af2c-ef9ffe39644b",
  "fixId": "9f2c...",
  "number": 12,
  "url": "https://github.com/owner/name/pull/12",
  "branch": "debugpilot/fix-9f2c51d0a3be",
  "createdAt": "2026-12-24T16:30:00.000Z"
}
```

If the fix already has a pull request, that one is returned with `200`. Other
responses: `409` if the fix is not approved, `422` if the token may not write to the
repository or the commit is not on the default branch, and `503` without a token.

The new branch starts at the commit that was tested and gets one commit with exactly
the approved edits. No existing branch is changed, and nothing is merged. The
description contains the root cause, the change and the test result. It leaves out
the error message, because pull requests of public repositories are public.

### AI analysis

`POST /ai/analyze` takes an error message (up to 20,000 characters) and
optionally a code snippet (up to 50,000) and its language (up to 50). The whole
request may be at most 100 KB.

```bash
curl -X POST http://localhost:3000/api/v1/ai/analyze \
  -H 'Content-Type: application/json' \
  -d '{"errorMessage":"TypeError: Cannot read properties of undefined (reading '"'name'"')","codeSnippet":"const user = users.find((u) => u.id === id);\nreturn user.name;","language":"TypeScript"}'
```

It responds `200` with an answer in this form:

```json
{
  "success": true,
  "summary": "No user has the given ID, so user is undefined.",
  "reasoning": "find returns undefined when nothing matches, and user.name is read without a check.",
  "confidence": 0.9,
  "suggestedActions": ["Handle the case where no user is found"]
}
```

`success` is `false` if the input was not enough to find a likely cause.
`confidence` is the model's own estimate from 0 to 1. The answer can be wrong.

Failures have the form `{ "statusCode", "error", "message" }`:

| Status | `error`            | Meaning                                                 |
| ------ | ------------------ | ------------------------------------------------------- |
| `502`  | `INVALID_RESPONSE` | The model's answer was malformed or incomplete          |
| `502`  | `UNAVAILABLE`      | OpenRouter failed, or rejected the key, model or credit |
| `503`  | `NOT_CONFIGURED`   | The key is not set                                      |
| `503`  | `RATE_LIMITED`     | Try again later, after `Retry-After` seconds if present |
| `504`  | `TIMEOUT`          | No answer in time                                       |

The API log has the exact cause and the duration of each analysis. It
also shows which models were tried.

The analysis is a LangGraph graph, `START -> aiOrchestrator -> validateResponse
-> END`. To add an agent, see `src/ai/graph/debugging.graph.ts`.

## Example

The web page does all of this for you. To use the API directly, log in first; `-b`
and `-c` keep the session in a file:

```bash
curl -c session.txt -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"<email>","password":"<password>"}'
```

Then register a repository:

```bash
curl -b session.txt -X POST http://localhost:3000/api/v1/repositories \
  -H 'Content-Type: application/json' \
  -d '{"repositoryUrl":"https://github.com/<owner>/<name>"}'
```

Then use the returned `id` and any commit SHA of that repository. The worker needs
`OPENROUTER_API_KEY`, and Docker to run the tests:

```bash
curl -b session.txt -X POST http://localhost:3000/api/v1/debug/jobs \
  -H 'Content-Type: application/json' \
  -d '{"repositoryId":"<repository id>","errorMessage":"TypeError: x is undefined","commitSha":"<commit sha>","autoRun":true}'

curl -b session.txt http://localhost:3000/api/v1/debug/jobs/<job id>   # repeat until testRunStatus is COMPLETED

# Read the diagnosis, the diff and the tests, then decide:
curl -b session.txt http://localhost:3000/api/v1/debug/jobs/<job id>/review
curl -b session.txt -X POST http://localhost:3000/api/v1/debug/jobs/<job id>/review \
  -H 'Content-Type: application/json' \
  -d '{"decision":"APPROVED","fixId":"<fixId>"}'

# With a GITHUB_TOKEN that may write to the repository:
curl -b session.txt -X POST http://localhost:3000/api/v1/debug/jobs/<job id>/pull-requests
```

To see an outage handled, stop Redis, post another job (`PENDING`), and start
Redis again.
