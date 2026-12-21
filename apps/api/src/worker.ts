import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PrismaService } from './common/prisma.service.js';
import { OutboxService } from './common/outbox.service.js';
import { AuditService } from './common/audit.service.js';
import { EnrollmentService } from './modules/enrollment/enrollment.service.js';
import { CommerceService } from './modules/commerce/commerce.service.js';
import { assertRuntimeConfig } from './common/config.js';
import { forwardXapi } from './modules/xapi/forward.js';
import { syncLtiGrades } from './modules/lti/services.js';
import { expireProjects, flushHeartbeats, handleEvent, migrateLegacyMediaKeys } from './worker/handlers.js';

assertRuntimeConfig();

/**
 * Tiến trình nền, chạy tách khỏi API:
 *  1. Outbox relay: đọc sự kiện chưa phát từ PostgreSQL, đẩy vào hàng đợi BullMQ (Valkey/Redis)
 *  2. Consumer: cấp quyền học, email, hóa đơn, chuyển mã video, cấp chứng chỉ
 *  3. Việc định kỳ: ghi nhịp tiến độ (30 giây), hết hạn đơn (1 phút), hết hạn dự án (1 giờ), đối soát VNPay (6 giờ sáng)
 */
const log = new Logger('Worker');
const prisma = new PrismaService();
const enroll = new EnrollmentService(prisma);
const commerce = new CommerceService(prisma, new OutboxService(), new AuditService(prisma), enroll);
const connection = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null });
const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const events = new Queue('domain-events', { connection });
const media = new Queue('media', { connection }); // chuyển mã nặng: hàng đợi riêng, chạy tuần tự

async function relayOnce() {
  // SKIP LOCKED: chạy nhiều worker cùng lúc cũng không lấy trùng dòng
  const batch = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; type: string; payload: unknown }[]>`
      SELECT id, type, payload FROM "OutboxEvent"
      WHERE "publishedAt" IS NULL ORDER BY "createdAt" LIMIT 50 FOR UPDATE SKIP LOCKED`;
    for (const r of rows) {
      const q = r.type === 'MediaUploaded' ? media : events;
      await q.add(r.type, { id: r.id, type: r.type, payload: r.payload }, {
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

const run = (job: any) => handleEvent(prisma, enroll, job.data);
new Worker('domain-events', run, { connection, concurrency: 4 }).on('failed', (job, err) => log.error(`Job ${job?.id} lỗi: ${err.message}`));
new Worker('media', run, { connection, concurrency: 1, lockDuration: 30 * 60_000 }).on('failed', (job, err) => log.error(`Media ${job?.id} lỗi: ${err.message}`));

const vnDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
/** Mỗi sáng sau 6 giờ (giờ Việt Nam) đối soát ngày hôm trước, nếu chưa chạy. */
async function dailyReconcile() {
  const nowVn = new Date(Date.now() + 7 * 3600_000);
  if (nowVn.getUTCHours() < 6) return;
  const y = vnDate(new Date(Date.now() - 86400_000));
  if (await prisma.reconciliationRun.findFirst({ where: { forDate: y } })) return;
  const r = await commerce.reconcile(y);
  log.log(`Đối soát VNPay ${y}: ${r.checked} đơn, lệch ${r.mismatched}`);
}

const every = (ms: number, fn: () => Promise<unknown>) => {
  const tick = () => fn().catch((e) => log.error(e?.message ?? e));
  void tick();
  return setInterval(tick, ms);
};

let stopping = false;
async function loop() {
  while (!stopping) {
    try { await relayOnce(); } catch (e) { log.error(e); }
    await new Promise((r) => setTimeout(r, 500));
  }
}
migrateLegacyMediaKeys(prisma).catch((e) => log.error(e?.message ?? e));
every(Number(process.env.HEARTBEAT_FLUSH_MS ?? 30_000), () => flushHeartbeats(prisma, redis));
every(60_000, () => commerce.expireOrders());
every(60 * 60_000, () => expireProjects(prisma));
every(10 * 60_000, dailyReconcile);
every(Number(process.env.XAPI_FORWARD_MS ?? 30_000), () => forwardXapi(prisma, log));
every(Number(process.env.LTI_GRADE_SYNC_MS ?? 60_000), () => syncLtiGrades(prisma, log));
log.log('Worker đã chạy: relay outbox, chuyển mã video, việc định kỳ');
void loop();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; setTimeout(() => process.exit(0), 800); });
