# syntax=docker/dockerfile:1
#
# One image that serves both the API and the built web app.
#   docker build -t sodapop .
#   docker run -p 4000:4000 -e DATABASE_URL=postgres://... -v sodapop-data:/app/data sodapop

# --- build: install everything, build the web app, bundle the API ------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci
COPY . .
RUN npm run build

# --- runtime dependencies only -------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --omit=dev --workspace=@sodapop/backend

# --- run -----------------------------------------------------------------------------
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/frontend/dist frontend/dist
COPY docker/entrypoint.sh /usr/local/bin/sodapop-entrypoint
# Uploaded files (and the embedded database, if DATABASE_URL is not set) live in
# /app/data. Mount a volume there to keep them across deployments.
ENV DATA_DIR=/app/data
RUN mkdir -p /app/data && chown node:node /app/data
# The entry point starts as root only long enough to make that directory
# writable, then runs the server as the unprivileged "node" user.
ENTRYPOINT ["sodapop-entrypoint"]
EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
