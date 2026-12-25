# Deployment

[Back to the README](../../README.md)

`compose.yaml` runs everything in Docker: the web page, the API, the worker,
PostgreSQL and Redis. In the `debugpilot` directory:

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
- **Tell it its public address.** Set `SITE_URL` in `.env`, such as
  `https://debug.example.com`, and rebuild. It adds the sitemap, the canonical link
  and the picture in link previews, which all need a full address.
- **Update:** `git pull`, then `docker compose up -d --build`. Migrations run by
  themselves before the API starts.
- **Back up:** `docker compose exec postgres pg_dump -U debugpilot debugpilot > backup.sql`
- **Logs:** `docker compose logs -f api worker`

Services that only host web pages, such as Vercel or Netlify, cannot run it: the
worker needs to run all the time and needs Docker.
