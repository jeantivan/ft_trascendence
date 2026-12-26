# Stage 1: install dependencies (including dev dependencies, needed to build)
FROM node:24.21.0-alpine AS deps
WORKDIR /app
# No "Update available" box from the Prisma CLI in dev, migrate and make seed: it
# reads like an error and fills the migrate lines make shows when the start fails
ENV PRISMA_HIDE_UPDATE_MESSAGE=true
# Install as node, not root: the dev and migrate stages run as node, and tools
# write caches inside node_modules (Vitest uses node_modules/.vitest-cache, #64)
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
# Clean npm's download cache in the same RUN: a later RUN would only hide it, and
# its ~540 MB would stay in this layer, in every image built from deps (#269)
RUN npm ci && npm cache clean --force

# Dev stage (make dev): no build, the source code is bind-mounted at runtime
# and `next dev` reloads on every change. Not used by the default build.
FROM deps AS dev
ENV NEXT_TELEMETRY_DISABLED=1
# Owned by node so the app can write to the uploads volume: Docker copies this
# owner into the volume the first time it is mounted (issue #23). Only in dev,
# migrate and runner, the stages that mount it. root for mkdir in /data, then node.
# Its subfolders are created here too, not by the app: with rootless Docker
# make dev runs as root (#236, #395, #415), and a folder it created would not be writable
# for node in make mode, which shares this volume
USER root
RUN mkdir -p /data/uploads/avatars /data/uploads/exports /data/uploads/resources && chown -R node:node /data/uploads
USER node
EXPOSE 3000
# Generate the Prisma client at start: ./web is bind-mounted over /app,
# so anything generated at build time would be hidden by the mount.
# Then load the demo data (prisma/seed.ts). A failing seed does not stop the
# app (it is only test data), but it prints SEED FAILED in the logs.
CMD ["sh", "-c", "npx prisma generate && { npx prisma db seed || echo 'SEED FAILED: see the error above. The app starts without demo data.'; } && npm run dev -- --hostname 0.0.0.0"]

# Migrate stage (migrate service, used by both make and make dev): applies the
# pending migrations, creates the initial Admin if missing (#213) and exits.
# make seed runs the demo data from here too. Both import app code (the sign-up
# password hash, the Prisma client), so the whole source is copied, not only
# prisma/. Keeps the Prisma CLI out of the final image.
FROM deps AS migrate
COPY --chown=node:node . .
RUN npx prisma generate
# Same as dev and runner: migrate mounts uploads for make seed (#395), so /data/uploads
# and its subfolders must exist and belong to node before the volume is initialized
USER root
RUN mkdir -p /data/uploads/avatars /data/uploads/exports /data/uploads/resources && chown -R node:node /data/uploads
USER node
CMD ["sh", "-c", "npx prisma migrate deploy && npx tsx prisma/initial-admin.ts"]

# Stage 2: build the app (generates .next/standalone)
FROM node:24.21.0-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The app imports the generated Prisma client, so it must exist before compiling
RUN npx prisma generate
RUN npm run build

# Stage 3: final image, only what is needed to run
FROM node:24.21.0-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# Same as in dev: the uploads volume and its subfolders must be writable by node (#23, #236, #395, #415)
RUN mkdir -p /data/uploads/avatars /data/uploads/exports /data/uploads/resources && chown -R node:node /data/uploads
USER node
EXPOSE 3000
CMD ["node", "server.js"]
