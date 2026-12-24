# DebugPilot

Autonomous AI debugging agent. **Current status: Phase 2, backend job management.**
Jobs are stored, queued and picked up by a background worker, but the worker
only simulates processing. There is no authentication, AI or GitHub integration
yet, so do not expose the API publicly.

| Part       | Stack                                 |
| ---------- | ------------------------------------- |
| `frontend` | React, TypeScript, Vite, Tailwind CSS |
| `backend`  | NestJS, TypeScript, REST API          |
| Database   | PostgreSQL, Prisma ORM 8              |
| Job queue  | Redis, BullMQ                         |
| `docs`     | [Database guide](docs/database.md)    |

## Requirements

- Node.js 22.18+ (22.x), 24.11+ (24.x) or 26+
- PostgreSQL 15+
- Redis 6.2+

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

## Environment variables

Set in `backend/.env`, which is git-ignored. The frontend needs none.

| Variable         | Required | Description                                                                                                 |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`   | Yes      | PostgreSQL connection string                                                                                |
| `REDIS_URL`      | No       | Redis connection string, `redis://localhost:6379` by default                                                |
| `PORT`           | No       | API port, `3000` by default                                                                                 |
| `TEST_REDIS_URL` | No       | Redis for `test:e2e`, `redis://localhost:6379/15` by default. Its `debug-jobs` queue is erased by the tests |

## API

All paths start with `/api/v1`.

| Method and path                | Purpose                                                               |
| ------------------------------ | --------------------------------------------------------------------- |
| `GET /health`                  | Service status                                                        |
| `POST /debug/jobs`             | Create and enqueue a job                                              |
| `GET /debug/jobs`              | List jobs, newest first; `?limit=` (1-100, default 50) and `?offset=` |
| `GET /debug/jobs/:id`          | Get one job                                                           |
| `PATCH /debug/jobs/:id/status` | Set the status, e.g. `{ "status": "CANCELLED" }`                      |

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
another. Invalid input gives `400` and an unknown repository or job `404`.

Statuses: `PENDING`, `QUEUED`, `ANALYZING`, `FIXING`, `TESTING`, `VERIFYING`,
`AWAITING_APPROVAL`, `APPROVED`, `REJECTED`, `APPLYING`, `PR_CREATED`, `FAILED`,
`CANCELLED`, and temporarily `COMPLETED`.

`PATCH` accepts any of them and only records the status: it does not enqueue the
job again. A job cancelled before a worker reaches it is skipped. To re-run a
finished job, post it again.

## How jobs are processed

1. The API stores the job as `PENDING`, adds its ID to the `debug-jobs` queue
   and marks it `QUEUED`.
2. A worker marks it `ANALYZING`, simulates two seconds of work, then marks it
   `COMPLETED`.
3. If processing fails, the job returns to `QUEUED` and is tried again after 1
   and 2 seconds. After three failed attempts it is `FAILED`.

If Redis is unavailable, the API keeps running and accepts jobs as `PENDING`.
They are enqueued automatically when Redis reconnects or the API restarts. If a
worker crashes, another one resumes its job, usually within a minute.

## Try it

There is no endpoint for repositories yet, so add one with
`psql "<your DATABASE_URL>"`:

```sql
WITH u AS (
  INSERT INTO users (id, name, email, password)
  VALUES (gen_random_uuid(), 'Demo', 'demo@example.com', 'not-a-real-hash')
  RETURNING id
)
INSERT INTO repositories (id, "userId", "repositoryUrl", name)
SELECT gen_random_uuid(), id, 'https://example.com/demo.git', 'demo' FROM u
RETURNING id;
```

With the API and worker running, use the returned ID:

```bash
curl -X POST http://localhost:3000/api/v1/debug/jobs \
  -H 'Content-Type: application/json' \
  -d '{"repositoryId":"<repository id>","errorMessage":"TypeError: x is undefined","commitSha":"abc123"}'

curl http://localhost:3000/api/v1/debug/jobs/<job id>   # COMPLETED after about 2 seconds
```

To see an outage handled, stop Redis, post another job (`PENDING`), and start
Redis again.

## Checks

| Command             | Backend | Frontend | Notes                               |
| ------------------- | ------- | -------- | ----------------------------------- |
| `npm run typecheck` | Yes     | Yes      |                                     |
| `npm run lint`      | Yes     | Yes      |                                     |
| `npm run build`     | Yes     | Yes      |                                     |
| `npm test`          | Yes     | No       | Unit tests, no services needed      |
| `npm run test:e2e`  | Yes     | No       | Needs Redis and a migrated database |
