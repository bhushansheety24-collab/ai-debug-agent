# Development

[Back to the README](../../README.md)

How to run DebugPilot without Docker and work on it.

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
[Accounts](api.md#accounts). The development server passes `/api` on to
`http://localhost:3000`; set `API_URL` to change that.

## Checks

| Command             | Backend | Frontend | Notes                                                                             |
| ------------------- | ------- | -------- | --------------------------------------------------------------------------------- |
| `npm run typecheck` | Yes     | Yes      |                                                                                   |
| `npm run lint`      | Yes     | Yes      |                                                                                   |
| `npm run build`     | Yes     | Yes      |                                                                                   |
| `npm test`          | Yes     | No       | Unit tests; need Git, no services                                                 |
| `npm run test:e2e`  | Yes     | No       | Needs Redis and a migrated database; the sandbox tests are skipped without Docker |
