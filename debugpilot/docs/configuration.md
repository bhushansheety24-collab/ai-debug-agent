# Configuration

[Back to the README](../../README.md)

All settings, and how to get the two keys.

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
