<div align="center">

<img src="debugpilot/frontend/public/favicon.svg" width="72" alt="">

# DebugPilot

**Paste an error. Get a tested fix. You decide whether it ships.**

![React](https://img.shields.io/badge/React-19-0f766e)
![NestJS](https://img.shields.io/badge/NestJS-12-0f766e)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-0f766e)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%2B-0f766e)
![Docker](https://img.shields.io/badge/Docker-Compose-0f766e)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Try a sample](#try-a-sample) · [Documentation](#documentation)

</div>

![A recording: an error is pasted, the agents find the cause and propose a fix, the tests pass, and a person approves it](debugpilot/docs/images/demo.gif)

<sub>A real run on a small sample project, with the waiting time sped up and GitHub simulated. [Watch as MP4](debugpilot/docs/images/demo.mp4)</sub>

DebugPilot is an AI debugging agent for public GitHub repositories. It finds the
cause of an error in the code, writes a fix, and runs the project's own tests with
and without it. Then it waits for a person: only an approved fix can become a pull
request, and nothing is ever merged automatically.

## Features

- **Finds the cause, not just the symptom.** Several agents read the stack trace and
  the code, then combine what they found into one diagnosis.
- **Proves the fix.** The tests run before and after the change in an isolated Docker
  container.
- **Leaves the decision to you.** You see the diff, the test output and any warnings
  before you approve or reject.
- **Opens the pull request.** One click creates a new branch with exactly the approved
  change.
- **Works with free AI models.** If one is busy, the next one takes over.
- **Protects secrets.** Files such as `.env` are never read, and known kinds of
  passwords and keys are masked before code is sent to the AI.

## How it works

```mermaid
flowchart LR
  A[Error and<br/>repository] --> B[Check out<br/>the commit]
  B --> C[Analyse<br/>the error]
  B --> D[Analyse<br/>the code]
  C --> E[Find the<br/>root cause]
  D --> E
  E --> F[Propose<br/>a fix]
  F --> G[Run the tests<br/>in a sandbox]
  G --> H{You decide}
  H -->|Approve| I[Pull request]
  H -->|Reject| J[Nothing<br/>changes]
```

Everything before your decision runs by itself. [Read more](debugpilot/docs/how-it-works.md)

## Architecture

![Architecture: the browser reaches the web server and the API, which saves to PostgreSQL and queues jobs in Redis. The worker runs the agents, using GitHub, OpenRouter and an isolated test sandbox](debugpilot/docs/images/architecture.png)

The worker is separate from the API because a run takes a minute or more. It stops
after the tests; only the API opens a pull request, and only for a fix that a person
approved.

## Quick start

You need [Docker](https://www.docker.com/products/docker-desktop) and a free
[OpenRouter key](https://openrouter.ai/settings/keys). GitHub Codespaces has Docker
already.

**1. Download it and create the settings files**

```bash
git clone https://github.com/bhushansheety24-collab/ai-debug-agent.git
cd ai-debug-agent/debugpilot
cp .env.example .env
cp backend/.env.example backend/.env
```

**2. Fill in the settings**

| File           | Setting              | Value                                                                                                                           |
| -------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `.env`         | `POSTGRES_PASSWORD`  | Any long password of letters and digits                                                                                         |
| `backend/.env` | `OPENROUTER_API_KEY` | Your OpenRouter key                                                                                                             |
| `backend/.env` | `GITHUB_TOKEN`       | Only for pull requests; remove the `#` in front and see [how to create it](debugpilot/docs/configuration.md#github-integration) |

**3. Start it**

```bash
docker compose up -d --build
```

**4. Open http://localhost:8080** and create your account. Do it right away: only the
first person can register. In Codespaces, open port 8080 from the **Ports** tab instead
and keep it private.

| Command                             | Purpose                 |
| ----------------------------------- | ----------------------- |
| `docker compose ps`                 | Is everything running?  |
| `docker compose logs -f api worker` | See what is happening   |
| `docker compose down`               | Stop; your data is kept |

## Try a sample

This project crashes when a guest without an account buys something. Put these three
files into a new **public** GitHub repository.

<details>
<summary>Show the files</summary>

`package.json`

```json
{
  "name": "debugpilot-sample",
  "version": "1.0.0",
  "type": "module",
  "scripts": { "test": "node --test" }
}
```

`src/cart.js`

```js
const customers = new Map([
  ["c1", { name: "Ada", discount: 0.1 }],
  ["c2", { name: "Grace", discount: 0 }],
]);

// Returns the total price of a cart, with the customer's discount.
export function cartTotal(cart) {
  const customer = customers.get(cart.customerId);
  const sum = cart.items.reduce(
    (total, item) => total + item.price * item.quantity,
    0,
  );
  return Math.round(sum * (1 - customer.discount));
}
```

`test/cart.test.js`

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { cartTotal } from "../src/cart.js";

const items = [{ price: 1000, quantity: 2 }];

test("applies the discount of a customer", () => {
  assert.equal(cartTotal({ customerId: "c1", items }), 1800);
});

test("charges guests the full price", () => {
  assert.equal(cartTotal({ customerId: undefined, items }), 2000);
});
```

</details>

Click **Debug an error**, enter the address of your repository, paste this error and
start:

```
TypeError: Cannot read properties of undefined (reading 'discount')
    at cartTotal (/app/src/cart.js:10:41)
    at checkout (/app/src/server.js:21:17)
```

After a minute or two you should see a small change to `src/cart.js`, and "The tests
failed before and pass with the fix."

## Good to know

- Only **public** GitHub repositories work so far. Tests run for **Node.js** and
  **Python** projects.
- Free OpenRouter accounts get about 50 requests a day. One run needs at least 4.
- The error and parts of the code are sent to the AI provider. Do not use it for code
  that must stay confidential.
- All users share all jobs.
- The worker controls Docker on its machine, so give DebugPilot a machine of its own,
  and use HTTPS on the internet. [Deployment guide](debugpilot/docs/deployment.md)

## Documentation

| Guide                                             | Contents                                     |
| ------------------------------------------------- | -------------------------------------------- |
| [How it works](debugpilot/docs/how-it-works.md)   | Each agent, the sandbox and the protections  |
| [Configuration](debugpilot/docs/configuration.md) | All settings, AI models and the GitHub token |
| [Deployment](debugpilot/docs/deployment.md)       | Running it on a server                       |
| [Development](debugpilot/docs/development.md)     | Running it without Docker, and the checks    |
| [API](debugpilot/docs/api.md)                     | All endpoints with examples                  |
| [Database](debugpilot/docs/database.md)           | The data model and migrations                |

## Built with

| Part      | Technology                            |
| --------- | ------------------------------------- |
| Web page  | React, TypeScript, Vite, Tailwind CSS |
| API       | NestJS, TypeScript                    |
| AI agents | LangGraph.js, OpenRouter, Zod         |
| Data      | PostgreSQL, Prisma, Redis, BullMQ     |
| Sandbox   | Docker                                |
