# DebugPilot

Autonomous AI debugging agent. Give it an error message and a public GitHub
repository. It then:

1. checks out the exact commit,
2. explains the error and looks for the code behind it,
3. combines both into a root cause,
4. proposes a fix as a diff,
5. runs the project's own tests with and without the fix in an isolated container,
6. waits for a person to approve or reject the fix, and
7. opens a GitHub pull request with the approved fix, on request.

Steps 1 to 5 run by themselves. Step 7 never happens without step 6, and DebugPilot
never merges. **Current status: Phase 12, all planned phases are complete.**

To run it on a server, see [Deployment](#deployment). To work on it, see
[Setup](#setup).

| Part       | Stack                                 |
| ---------- | ------------------------------------- |
| `frontend` | React, TypeScript, Vite, Tailwind CSS |
| `backend`  | NestJS, TypeScript, REST API          |
| Database   | PostgreSQL, Prisma ORM 8              |
| Job queue  | Redis, BullMQ                         |
| AI         | OpenRouter, LangGraph.js, Zod         |
| `docs`     | [Database guide](docs/database.md)    |

## Requirements

- Node.js 22.18+ (22.x), 24.11+ (24.x) or 26+
- PostgreSQL 15+
- Redis 6.2+
- Git 2.36+ on the machine that runs the worker
- Docker on the machine of the worker, only for testing fixes

## Setup

Run these from the `debugpilot` directory.

### 1. Create the database

In `psql`, connected as a PostgreSQL superuser:

```sql
CREATE ROLE debugpilot WITH LOGIN PASSWORD 'change-me';
CREATE DATABASE debugpilot OWNER debugpilot;
```

### 2. Start Redis

```bash
# Ubuntu / Debian
sudo apt install redis-server
sudo systemctl start redis-server

# macOS
brew install redis
brew services start redis

redis-cli ping          # PONG
```

For anything beyond local development, turn on Redis persistence (AOF) and set
`maxmemory-policy noeviction`, as BullMQ requires.

### 3. API

```bash
cd backend
npm install
cp .env.example .env    # then set DATABASE_URL
npm run db:migrate      # create or update the tables
npm run start:dev       # http://localhost:3000/api/v1
```

Check it with `curl http://localhost:3000/api/v1/health`:

```json
{ "status": "ok", "service": "DebugPilot API" }
```

The API queries the database once at startup and exits with an error if it
cannot, for example because PostgreSQL is stopped or migrations are missing.

### 4. Background worker

The worker is a separate process. In a second terminal, once the API has
started (its watcher also compiles the worker):

```bash
cd backend
npm run start:worker:dev
```

In production, run `npm run build` once, then `npm run start:prod` and
`npm run start:worker` as two processes. You can run several workers.

### 5. Frontend

In a third terminal:

```bash
cd frontend
npm install
npm run dev             # http://localhost:5173
```

Open the page and create the first account. After that, registration is closed; see
[Accounts](#accounts). The development server passes `/api` on to
`http://localhost:3000`; set `API_URL` to change that.

## Environment variables

Set in `backend/.env`, which is git-ignored. The frontend needs none.

| Variable                     | Default                     | Description                                                         |
| ---------------------------- | --------------------------- | ------------------------------------------------------------------- |
| `DATABASE_URL`               | Required                    | PostgreSQL connection string                                        |
| `REDIS_URL`                  | `redis://localhost:6379`    | Redis connection string                                             |
| `PORT`                       | `3000`                      | API port                                                            |
| `ALLOW_REGISTRATION`         | `false`                     | `true` lets everyone who can reach the API create an account        |
| `OPENROUTER_API_KEY`         | None                        | OpenRouter key, see below. Required for AI analysis                 |
| `OPENROUTER_MODEL`           | Free models, see below      | Models in order of preference, separated by commas                  |
| `OPENROUTER_SWITCH_SECONDS`  | `5`                         | Silence after which the next model is tried                         |
| `OPENROUTER_TIMEOUT_SECONDS` | `60`                        | Limit for `POST /ai/analyze`, all models included                   |
| `AGENT_TIMEOUT_SECONDS`      | `180`                       | The same limit for one attempt of an agent                          |
| `GITHUB_TOKEN`               | None                        | Needed for pull requests; raises GitHub's API limit, see below      |
| `WORKSPACE_ROOT`             | `~/.debugpilot/workspaces`  | Where the worker checks out repositories                            |
| `WORKSPACE_TTL_HOURS`        | `24`                        | How long to keep a finished job's workspace                         |
| `GIT_TIMEOUT_SECONDS`        | `120`                       | Limit for each Git command, including the download                  |
| `MAX_REPOSITORY_MB`          | `500`                       | Limit for the download, and for the files of the commit             |
| `MAX_REPOSITORY_FILES`       | `50000`                     | Limit for the number of files                                       |
| `MAX_SCAN_FILE_KB`           | `1024`                      | Larger files are not read by the scanner                            |
| `SANDBOX_MEMORY_MB`          | `2048`                      | Memory of a sandbox; half of it can hold files                      |
| `SANDBOX_TIMEOUT_SECONDS`    | `300`                       | Limit for the installation and for each run of the tests            |
| `SANDBOX_NODE_IMAGE`         | `node:22-slim`              | Docker image for Node.js projects                                   |
| `SANDBOX_PYTHON_IMAGE`       | `python:3.12-slim`          | Docker image for Python projects                                    |
| `TEST_REDIS_URL`             | `redis://localhost:6379/15` | Redis for `test:e2e`. Its `debug-jobs` queue is erased by the tests |

Behind an HTTP proxy, set `HTTPS_PROXY` and also `NODE_USE_ENV_PROXY=1`, which
Node.js needs in order to use it.

## OpenRouter

Everything except the AI analyses works without a key.

1. Create a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys),
   with a credit limit if your account has credit.
2. Set it in `backend/.env` and restart the API:

   ```bash
   OPENROUTER_API_KEY=<your key>
   ```

By default only free models are used, in this order:

1. `nvidia/nemotron-3.5-super-vl:free`
2. `z-ai/glm-5.3:free`
3. `google/gemma-4-31b-it:free`
4. `openrouter/free`, which lets OpenRouter pick any free model

The next model is tried at once if one is unavailable, rate limited or gives an
incomplete answer, and after `OPENROUTER_SWITCH_SECONDS` if it sends nothing. A
model that has started answering may take longer, as long as it keeps sending:
free models often need 5 to 40 seconds for a whole answer.

Free models are often busy, and accounts that never bought credit get 50 free
requests per day. Each model tried can count as one. To use other models, set
`OPENROUTER_MODEL`, for example to
`z-ai/glm-5.3:free,openrouter/free`. Models without `:free` cost money. With a
model that thinks silently before it answers, raise `OPENROUTER_SWITCH_SECONDS`.

The key stays in the backend and is removed from log messages. The submitted
error and code are sent to OpenRouter and the provider of the model, so do not
submit secrets. Providers of free models may train on them; you can disallow that
in your [OpenRouter privacy settings](https://openrouter.ai/settings/privacy),
which leaves fewer models. LangGraph also sends them to LangSmith if you set
`LANGSMITH_TRACING=true`.

## GitHub integration

Public repositories need no setup. Without a token, GitHub allows 60 API
requests per hour and IP address. A token as `GITHUB_TOKEN` raises that. It is used
for the GitHub API only, never for cloning public repositories.

To open pull requests, the token must be allowed to write to the repository. Create
a [fine-grained token](https://github.com/settings/personal-access-tokens) for only
the repositories that DebugPilot may change, with the permissions **Contents: Read
and write** and **Pull requests: Read and write**. Set it in `backend/.env` and
restart the API. Pull requests are opened in the name of the token's owner.

Private repositories are detected and refused. To support them later, implement
`GitHubCredentials` (`src/github/github-credentials.ts`) with GitHub App
installation tokens; API calls and Git already take their token from there.

## API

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

## How jobs are processed

1. The API stores the job as `PENDING`, adds its ID to the `debug-jobs` queue
   and marks it `QUEUED`.
2. A worker marks it `ANALYZING`, checks out the commit and scans the files.
3. It marks the job `COMPLETED`. Later phases will continue from here instead.

Temporary problems, such as a network error or timeout, return the job to
`QUEUED`; it is tried again after 1 and 2 seconds and is `FAILED` after three
attempts. Problems that retrying cannot fix, such as a missing commit or a
repository that is too large, make it `FAILED` at once.

If Redis is unavailable, the API keeps running and accepts jobs as `PENDING`.
They are enqueued automatically when Redis reconnects or the API restarts. If a
worker crashes, another one resumes its job, usually within a minute.

## How repository checkout works

Checkout runs only in the worker, never in an HTTP request.

1. An abbreviated SHA is expanded through the GitHub API. The result must start
   with what was requested, so a branch with a SHA-like name cannot take its
   place.
2. An empty directory named after the job is created below `WORKSPACE_ROOT`.
3. Only that commit is downloaded, without history, submodules or Git LFS files.
4. The size and number of its files are checked before any is written.
5. The commit is checked out and `HEAD` is compared with the requested SHA. A
   mismatch or missing commit fails the job; no other commit is ever used.
6. The files are scanned.

Repositories are treated as untrusted. Git runs without a shell, hooks, filters,
user configuration or access to DebugPilot's secrets, and only over HTTPS.
Symlinks are written as plain text files. Nothing from a repository is executed.
The scanner opens only dependency manifests; files that may hold secrets, such as
`.env` or private keys, are counted but neither opened nor listed. They do exist
in the workspace, so later phases must use `isSensitiveFile`
(`src/checkout/scan-rules.ts`) before reading files.

### Workspaces

A failed checkout is removed at once. Workspaces of finished jobs are removed
after `WORKSPACE_TTL_HOURS`, and those of deleted jobs at the next cleanup, which
runs when a worker starts and then hourly. Unfinished jobs keep theirs.

Do not point installations with different databases at the same `WORKSPACE_ROOT`:
each would remove the other's workspaces. Keep it outside this project, so that
its tools do not pick up the checked-out files.

## How the Error Analyzer works

The agent is in `src/ai/agents/error-analyzer`, a LangGraph graph: `START ->
parseError -> analyzeError -> validateAssessment -> END`.

1. **Parse.** Secrets in the error are masked, then its stack frames are read by
   code, without AI. JavaScript, Python, Java, C#, Go, Ruby, PHP, Rust and
   compiler messages are supported. Frames of libraries are
   marked, in Java and C# only for well-known packages.
2. **Analyze.** The model gets the error, its frames and the languages and
   frameworks found by the scanner. It gets no source code.
3. **Validate.** The answer must match the schema. The model names the origin by
   the number of a frame, so it cannot make up a location.

What the agents have in common, such as their queues, retries and storage, is in
`src/ai/agents/shared`.

## How the Code Analyzer works

The agent is in `src/ai/agents/code-analyzer`, a LangGraph graph: `START ->
selectFiles -> analyzeCode -> validateFindings -> END`.

1. **Select files.** File names, line numbers, function names and messages are
   taken from the error and looked up in the job's workspace. Source directories
   found by the scanner go before tests, and files imported by the best matches
   are added. A vague error falls back to entry points such as `main` or `index`.
2. **Analyze.** Up to 8 files are sent to the model with their imports, functions
   and numbered lines, 50,000 characters in all. Of files over 200 lines, only the
   start and the surroundings of relevant lines are sent.
3. **Validate.** The answer must match the schema. Findings about files the model
   was not shown are dropped, as are line numbers it did not see.

A failed attempt is repeated once after 10 seconds, except for a missing API key
or workspace.

It reads only source files inside the job's workspace, never changes or runs
them, and skips `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`,
`vendor`, generated files, files over `MAX_SCAN_FILE_KB`, symlinks, and files that
may hold secrets, such as `.env`. Passwords, tokens and keys written into the code
or error are masked before they are sent. That works by pattern and cannot catch
everything, so do not analyse repositories whose code must stay confidential.

## How the Root Cause agent works

The agent is in `src/ai/agents/root-cause`, a LangGraph graph: `START ->
collectEvidence -> diagnose -> validateDiagnosis -> END`.

1. **Collect evidence.** The files that the Code Analyzer used are read again from
   the workspace, those with findings first, with the same limits and protection
   of secrets.
2. **Diagnose.** The model gets the error, both analyses and this code. It is told
   to check the analyses against the code and to look for the origin of a wrong
   value instead of the place where it caused the error.
3. **Validate.** The answer must match the schema. Locations in files the model
   was not shown and findings that do not exist are dropped.

## How the Fix agent works

The agent is in `src/ai/agents/fix`, a LangGraph graph: `START -> readCode ->
proposeFix -> validateFix -> END`. It only stores a proposal. No file in the
workspace or on GitHub is changed.

1. **Read code.** The files of the diagnosis and those that the Code Analyzer used
   are read from the workspace, with the same limits and protection of secrets.
2. **Propose.** The model names the exact lines to replace and their replacement.
   It cannot create, rename or delete files.
3. **Validate.** Code, not the model, builds the diff. The whole answer is refused
   if one edit is of a file the model was not shown, replaces lines that do not
   exist, overlaps another, changes a line with a masked secret or adds invisible
   characters.

## How the Test agent works

The agent is in `src/ai/agents/test-run`, the sandbox in `src/sandbox`. This is the
only place where code of a repository runs, and it runs only inside a container.

1. **Plan.** The project of the changed files is looked up. Node.js projects need a
   `test` script in `package.json` and are installed with npm, from
   `package-lock.json` if there is one. Python projects are tested with pytest, which
   also runs unittest tests, and installed from `requirements*.txt`.
2. **Install.** A container gets a copy of the project, without files that may hold
   secrets, such as `.env`. It has network access for now, so only the package
   manager runs: npm without install scripts, and pip with ready-made packages from
   PyPI only. Requirements that are paths, URLs or options are refused.
3. **Test.** The network is removed for good. The tests run, the fix is written into
   the container, and the tests run again.

The container shares no files or settings with the worker's machine. The code runs
as an ordinary user without any special rights, on a read-only system, with limits
on memory, processors, processes, disk space and time. The container is deleted
afterwards.

What this means in practice:

- Tests that need the internet, a database or the files left out will fail.
- Packages that must be compiled or need an install script may not work.
- Containers share the kernel of the machine. For hostile repositories, run the
  worker on a machine of its own.
- The user of the worker must be allowed to use Docker, which amounts to
  administrator rights on that machine. The API does not need it.
- The first run downloads the image. Behind a proxy with its own certificate, set
  `SANDBOX_NODE_IMAGE` and `SANDBOX_PYTHON_IMAGE` to images that contain it.

## Deployment

`compose.yaml` runs everything in Docker: the web page, the API, the worker,
PostgreSQL and Redis. In this directory:

```bash
cp .env.example .env                    # set POSTGRES_PASSWORD
cp backend/.env.example backend/.env    # set OPENROUTER_API_KEY and GITHUB_TOKEN
docker compose up -d --build
```

Open http://localhost:8080 and create the first account **right away**, because
whoever comes first gets it. `DATABASE_URL`, `REDIS_URL`, `PORT` and
`WORKSPACE_ROOT` in `backend/.env` are ignored here.

- **Use a machine of its own.** The worker controls the host's Docker in order to
  start test containers, which is as powerful as root on the host. The tests
  themselves run without network and without privileges.
- **Use HTTPS on the internet.** By default the page is reachable only from the
  machine itself. Put a web server or tunnel that provides HTTPS in front of it,
  passing on the `Host` header and setting `X-Forwarded-Proto` and
  `X-Forwarded-For`. `LISTEN` in `.env` changes the address and port.
- **Update:** `git pull`, then `docker compose up -d --build`. Migrations run by
  themselves before the API starts.
- **Back up:** `docker compose exec postgres pg_dump -U debugpilot debugpilot > backup.sql`
- **Logs:** `docker compose logs -f api worker`

Services that only host web pages, such as Vercel or Netlify, cannot run it: the
worker needs to run all the time and needs Docker.

## Submit a debugging job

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

## Checks

| Command             | Backend | Frontend | Notes                                                                             |
| ------------------- | ------- | -------- | --------------------------------------------------------------------------------- |
| `npm run typecheck` | Yes     | Yes      |                                                                                   |
| `npm run lint`      | Yes     | Yes      |                                                                                   |
| `npm run build`     | Yes     | Yes      |                                                                                   |
| `npm test`          | Yes     | No       | Unit tests; need Git, no services                                                 |
| `npm run test:e2e`  | Yes     | No       | Needs Redis and a migrated database; the sandbox tests are skipped without Docker |
