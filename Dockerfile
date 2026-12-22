# Một Dockerfile, bốn image: api, worker, web, admin (Node 24).
#   docker build --target api -t lms-api .
#   docker build --target web -t lms-web .
# Image chạy chỉ chứa phần cần để chạy: API là dist cộng thư viện dependencies (không có CLI Prisma, TypeScript);
# web và admin là bản build tự chứa của Next.js (.next/standalone). Bước migrate dùng stage build (có CLI Prisma).
ARG NODE_IMAGE=node:24-bookworm-slim
# API_OS=base chỉ để thử image trên máy không tải được gói Debian (không chuyển mã video, không in chứng chỉ được)
ARG API_OS=media-os

FROM ${NODE_IMAGE} AS base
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
# Thư viện chạy của API. @prisma/client khai CLI Prisma là phụ thuộc ngang hàng nên pnpm vẫn kéo CLI và công cụ của nó
# (Prisma Studio, PGlite, TypeScript): xóa đi, cùng phần bộ dịch truy vấn cho các CSDL khác PostgreSQL.
RUN pnpm --config.auto-install-peers=false --filter @lms/api deploy --prod --legacy /out/api \
 && cd /out/api && rm -rf src storage samples scripts test prisma prisma.config.ts nest-cli.json vitest.config.ts tsconfig*.json *.tsbuildinfo \
 && cd node_modules/.pnpm && rm -rf prisma@* @prisma+studio-core@* @prisma+dev@* @electric-sql+* effect@* typescript@* \
 && find . -path '*@prisma/client/runtime/*' \( -name '*cockroachdb*' -o -name '*mysql*' -o -name '*sqlite*' -o -name '*sqlserver*' \) -delete

# Hệ điều hành cho API và worker: ffmpeg (chuyển mã video), phông DejaVu (chứng chỉ PDF tiếng Việt)
FROM base AS media-os
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*

FROM ${API_OS} AS api
COPY --from=build --chown=node:node /out/api /app/apps/api
WORKDIR /app/apps/api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 STORAGE_DIR=/data/storage
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM api AS worker
# Worker không mở cổng: kiểm tra tệp nhịp sống worker ghi mỗi 30 giây
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "const s=require('fs').statSync(process.env.WORKER_ALIVE_FILE||'/tmp/lms-worker-alive');process.exit(Date.now()-s.mtimeMs<120000?0:1)"]
CMD ["node", "dist/worker.js"]

FROM base AS web
COPY --from=build --chown=node:node /app/apps/web/.next/standalone /app
COPY --from=build --chown=node:node /app/apps/web/.next/static /app/apps/web/.next/static
WORKDIR /app/apps/web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]

FROM base AS admin
COPY --from=build --chown=node:node /app/apps/admin/.next/standalone /app
COPY --from=build --chown=node:node /app/apps/admin/.next/static /app/apps/admin/.next/static
WORKDIR /app/apps/admin
ENV NODE_ENV=production PORT=3001 HOSTNAME=0.0.0.0
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
