import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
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
import { cleanStaleUploads, expireProjects, flushHeartbeats, handleEvent, migrateLegacyMediaKeys } from './worker/handlers.js';
import { WORKER_BEAT_KEY } from './common/redis.service.js';
import { LibraryService } from './modules/library/library.service.js';
import { discoverLibrary, libraryConfig } from './modules/library/dspace.js';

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
    const rows = await tx.$queryRaw<{ id: string; type: string; payload: unknown; attempts: number }[]>`
      SELECT id, type, payload, attempts FROM "OutboxEvent"
      WHERE "publishedAt" IS NULL AND "processedAt" IS NULL AND "deadAt" IS NULL ORDER BY "createdAt" LIMIT 50 FOR UPDATE SKIP LOCKED`;
    for (const r of rows) {
      const q = r.type === 'MediaUploaded' ? media : events;
      // Mã việc kèm số lần phát, để phát lại một sự kiện (sau khi mất hàng đợi hay khi quản trị bấm Chạy lại) không bị BullMQ bỏ qua vì trùng mã
      await q.add(r.type, { id: r.id, type: r.type, payload: r.payload }, {
        jobId: `${r.id}-${r.attempts + 1}`, attempts: JOB_ATTEMPTS, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000,
      });
    }
    if (rows.length) {
      await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { publishedAt: new Date(), attempts: { increment: 1 } } });
    }
    return rows.length;
  });
  if (batch) log.log(`Relay: đã đẩy ${batch} sự kiện vào hàng đợi`);
}

const JOB_ATTEMPTS = Math.max(1, Number(process.env.JOB_ATTEMPTS ?? 8));
/** Chạy bộ xử lý; xong thì đánh dấu sự kiện đã xử lý (chỉ khi đó mới coi là xong, không phải lúc đẩy vào hàng đợi). */
const run = async (job: any) => {
  await handleEvent(prisma, enroll, job.data);
  await prisma.outboxEvent.update({ where: { id: job.data.id }, data: { processedAt: new Date(), lastError: null } }).catch(() => {});
};
/** Lỗi đủ số lần thử: chuyển vào hàng chờ lỗi (deadAt) để quản trị xem lỗi và bấm Chạy lại. */
const onFailed = (label: string) => async (job: any, err: Error) => {
  log.error(`${label} ${job?.id} lỗi (lần ${job?.attemptsMade}): ${err.message}`);
  if (!job?.data?.id) return;
  const dead = (job.attemptsMade ?? 0) >= (job.opts?.attempts ?? JOB_ATTEMPTS);
  await prisma.outboxEvent.update({
    where: { id: job.data.id },
    data: { lastError: String(err.message).slice(0, 1000), ...(dead ? { deadAt: new Date() } : {}) },
  }).catch(() => {});
  if (dead) log.error(`${label} ${job.data.type} ${job.data.id}: hết ${JOB_ATTEMPTS} lần thử, chuyển vào hàng chờ lỗi`);
};
new Worker('domain-events', run, { connection, concurrency: 4 }).on('failed', onFailed('Job'));
new Worker('media', run, { connection, concurrency: 1, lockDuration: 30 * 60_000 }).on('failed', onFailed('Media'));

/**
 * Sự kiện đã đẩy vào hàng đợi lâu mà chưa xử lý xong, chưa vào hàng chờ lỗi (Valkey mất dữ liệu, việc bị xóa):
 * phát lại. Bộ xử lý chạy đúng một lần nhờ ProcessedEvent nên phát lại không sinh trùng.
 */
async function republishStuck() {
  const r = await prisma.$executeRaw`UPDATE "OutboxEvent" SET "publishedAt" = NULL
    WHERE "processedAt" IS NULL AND "deadAt" IS NULL AND "publishedAt" IS NOT NULL
      AND "publishedAt" < now() - (CASE WHEN type = 'MediaUploaded' THEN interval '90 minutes' ELSE interval '20 minutes' END)`;
  if (r) log.warn(`Phát lại ${r} sự kiện bị kẹt trong hàng đợi`);
}

/** Nhịp sống của worker: API đọc khóa này để cảnh báo trên trang quản trị khi worker im lặng. */
// Docker kiểm tra sức khỏe worker bằng thời điểm sửa của tệp này (worker không mở cổng HTTP)
export const WORKER_ALIVE_FILE = process.env.WORKER_ALIVE_FILE ?? '/tmp/lms-worker-alive';
const beat = async () => {
  await redis.set(WORKER_BEAT_KEY, new Date().toISOString(), 'EX', 180);
  await writeFile(WORKER_ALIVE_FILE, new Date().toISOString());
};

const vnDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
/** Mỗi sáng sau 6 giờ (giờ Việt Nam) đối soát ngày hôm trước; ngày nào trong 7 ngày gần nhất bị lỡ (worker dừng) thì chạy bù. */
async function dailyReconcile() {
  const nowVn = new Date(Date.now() + 7 * 3600_000);
  if (nowVn.getUTCHours() < 6) return;
  for (let back = 7; back >= 1; back--) {
    const y = vnDate(new Date(Date.now() - back * 86400_000));
    if (await prisma.reconciliationRun.findFirst({ where: { forDate: y } })) continue;
    const r = await commerce.reconcile(y);
    log.log(`Đối soát VNPay ${y}: ${r.checked} đơn, lệch ${r.mismatched}`);
  }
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
every(60 * 60_000, () => cleanStaleUploads(prisma));
every(10 * 60_000, dailyReconcile);
every(5 * 60_000, republishStuck);
every(30_000, beat);
every(Number(process.env.XAPI_FORWARD_MS ?? 30_000), () => forwardXapi(prisma, log));
every(Number(process.env.LTI_GRADE_SYNC_MS ?? 60_000), () => syncLtiGrades(prisma, log));
// Thư viện số: chế độ oai thu thập bản ghi mới, rồi cập nhật thông tin và quyền tải của tài liệu đã gắn vào bài
const library = new LibraryService(prisma);
every(Number(process.env.LIBRARY_SYNC_MS ?? 30 * 60_000), async () => {
  await discoverLibrary(true);
  const cfg = libraryConfig();
  if (!cfg) return;
  if (cfg.mode === 'oai') {
    const last = await prisma.librarySync.findUnique({ where: { id: 'dspace' } });
    // Lượt dở dang (còn resumptionToken) thì đọc tiếp ngay lần chạy sau, không đợi hết chu kỳ
    if (last?.resumeToken || !last?.lastRunAt || Date.now() - last.lastRunAt.getTime() > cfg.refreshHours * 3600_000) {
      const r = await library.harvest();
      log.log(`Thư viện số: thu thập OAI-PMH ${r.harvested} bản ghi${r.more ? ', còn tiếp' : ''}`);
    }
  }
  const r = await library.refreshDue();
  if (r.checked) log.log(`Thư viện số: cập nhật ${r.checked} tài liệu đã gắn`);
});
log.log('Worker đã chạy: relay outbox, chuyển mã video, việc định kỳ');
void loop();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; setTimeout(() => process.exit(0), 800); });
