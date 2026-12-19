import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PrismaService } from './common/prisma.service.js';
import { EnrollmentService } from './modules/enrollment/enrollment.service.js';
import { expireProjects, handleEvent } from './worker/handlers.js';

/**
 * Tiến trình nền, chạy tách khỏi API:
 *  1. Outbox relay: đọc sự kiện chưa phát từ PostgreSQL, đẩy vào hàng đợi BullMQ (Valkey/Redis)
 *  2. Consumer: xử lý sự kiện (cấp quyền học, gửi email, hóa đơn)
 *  3. Việc định kỳ: hết hạn dự án
 */
const log = new Logger('Worker');
const prisma = new PrismaService();
const enroll = new EnrollmentService(prisma);
const connection = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null });
const queue = new Queue('domain-events', { connection });

async function relayOnce() {
  // SKIP LOCKED: chạy nhiều worker cùng lúc cũng không lấy trùng dòng
  const batch = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; type: string; payload: unknown }[]>`
      SELECT id, type, payload FROM "OutboxEvent"
      WHERE "publishedAt" IS NULL ORDER BY "createdAt" LIMIT 50 FOR UPDATE SKIP LOCKED`;
    for (const r of rows) {
      await queue.add(r.type, { id: r.id, type: r.type, payload: r.payload }, {
        jobId: r.id, attempts: 8, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000,
      });
    }
    if (rows.length) {
      await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { publishedAt: new Date(), attempts: { increment: 1 } } });
    }
    return rows.length;
  });
  if (batch) log.log(`Relay: đã đẩy ${batch} sự kiện vào hàng đợi`);
}

new Worker('domain-events', async (job) => handleEvent(prisma, enroll, job.data), { connection, concurrency: 4 })
  .on('failed', (job, err) => log.error(`Job ${job?.id} lỗi: ${err.message}`));

let stopping = false;
async function loop() {
  while (!stopping) {
    try {
      await relayOnce();
    } catch (e) {
      log.error(e);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}
setInterval(() => expireProjects(prisma).catch((e) => log.error(e)), 60 * 60_000);
await expireProjects(prisma);
log.log('Worker đã chạy: relay outbox mỗi 0,5 giây');
void loop();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; setTimeout(() => process.exit(0), 800); });
