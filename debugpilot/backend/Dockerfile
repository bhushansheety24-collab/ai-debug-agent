FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Applies the database migrations, then ends. Needs the Prisma CLI.
FROM build AS migrate
USER node
CMD ["npm", "run", "db:migrate"]

FROM build AS production
RUN npm prune --omit=dev

FROM node:22-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production /app/package.json ./
COPY --from=production /app/node_modules ./node_modules
COPY --from=production /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

# The larger image contains Git. Runs as root to use the host's Docker socket,
# which gives control of the host anyway.
FROM node:22 AS worker
ENV NODE_ENV=production WORKSPACE_ROOT=/workspaces
WORKDIR /app
COPY --from=docker:29-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=production /app/package.json ./
COPY --from=production /app/node_modules ./node_modules
COPY --from=production /app/dist ./dist
VOLUME /workspaces
CMD ["node", "dist/worker.js"]
