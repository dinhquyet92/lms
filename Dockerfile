# Một Dockerfile, bốn image: api, worker, web, admin.
#   docker build --target api -t lms-api .
#   docker build --target web -t lms-web .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile

FROM deps AS build
# Địa chỉ API mà Next.js chuyển tiếp /api/* tới (ghi vào bản build)
ENV API_INTERNAL_URL=http://api:4000
COPY . .
# prisma generate không cần kết nối CSDL, chỉ cần biến có mặt
RUN DATABASE_URL=postgresql://build@localhost/build pnpm --filter @lms/api exec prisma generate \
 && pnpm --filter @lms/api build && pnpm --filter @lms/web build && pnpm --filter @lms/admin build

# API và worker cần ffmpeg (chuyển mã video) và phông DejaVu (chứng chỉ PDF tiếng Việt)
FROM base AS api
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app /app
WORKDIR /app/apps/api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 STORAGE_DIR=/data/storage
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]

FROM api AS worker
CMD ["node", "dist/worker.js"]

FROM base AS web
COPY --from=build --chown=node:node /app /app
WORKDIR /app/apps/web
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000", "-H", "0.0.0.0"]

FROM base AS admin
COPY --from=build --chown=node:node /app /app
WORKDIR /app/apps/admin
ENV NODE_ENV=production
USER node
EXPOSE 3001
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3001", "-H", "0.0.0.0"]
