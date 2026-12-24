# DebugPilot

Autonomous AI debugging agent. **Current status: Phase 1, project foundation.**
There is no authentication, queueing, AI or GitHub integration yet.

| Part       | Stack                                       |
| ---------- | ------------------------------------------- |
| `frontend` | React, TypeScript, Vite, Tailwind CSS       |
| `backend`  | NestJS, TypeScript, REST API                |
| Database   | PostgreSQL, Prisma ORM 8                    |
| `docs`     | [Database guide](docs/database.md)          |

## Requirements

- Node.js 22.18+ (22.x), 24.11+ (24.x) or 26+
- PostgreSQL 15+

## Setup

Run these from the `debugpilot` directory.

### 1. Create the database

In `psql`, connected as a PostgreSQL superuser:

```sql
CREATE ROLE debugpilot WITH LOGIN PASSWORD 'change-me';
CREATE DATABASE debugpilot OWNER debugpilot;
```

### 2. Backend

```bash
cd backend
npm install
cp .env.example .env    # then set DATABASE_URL
npm run db:migrate      # create the tables
npm run start:dev       # http://localhost:3000/api/v1
```

Check it with `curl http://localhost:3000/api/v1/health`:

```json
{ "status": "ok", "service": "DebugPilot API" }
```

The API queries the database once at startup and exits with an error if it
cannot, for example because PostgreSQL is stopped or migrations are missing.

### 3. Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev             # http://localhost:5173
```

## Environment variables

Set in `backend/.env`, which is git-ignored. The frontend needs none.

| Variable       | Required | Description                          |
| -------------- | -------- | ------------------------------------ |
| `DATABASE_URL` | Yes      | PostgreSQL connection string         |
| `PORT`         | No       | API port, `3000` by default          |

## Checks

| Command             | Backend | Frontend | Notes                              |
| ------------------- | ------- | -------- | ---------------------------------- |
| `npm run typecheck` | Yes     | Yes      |                                    |
| `npm run lint`      | Yes     | Yes      |                                    |
| `npm run build`     | Yes     | Yes      |                                    |
| `npm test`          | Yes     | No       | Unit tests                         |
| `npm run test:e2e`  | Yes     | No       | Needs a running, migrated database |
