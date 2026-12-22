import { Controller, Get, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService, WORKER_BEAT_KEY } from '../../common/redis.service.js';
import { renderMetrics, type Gauge } from '../../common/metrics.js';
import { storage } from '../../adapters/storage.js';

/** Khóa Valkey mà script sao lưu ghi thời điểm sao lưu thành công gần nhất (giây kể từ 1970). */
export const BACKUP_KEY = 'lms:backup:last';
const withTimeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('quá thời gian')), ms))]);

/**
 * Kiểm tra sức khỏe và số đo cho giám sát.
 *  - /health: tiến trình còn sống (không đụng CSDL), cho Docker và Nginx.
 *  - /health/ready: CSDL, Valkey, kho file trả lời được; kèm tình trạng worker. 503 khi CSDL hay Valkey lỗi.
 *  - /metrics: số đo Prometheus. Hai đường sau chỉ gọi được trong mạng nội bộ (Nginx chặn, API từ chối khi có X-LMS-Edge).
 */
@Controller()
export class SystemController {
  constructor(private prisma: PrismaService, private redis: RedisService) {}

  @Public() @SkipThrottle() @Get('health')
  live() {
    return { status: 'ok', uptimeSec: Math.round(process.uptime()) };
  }

  private async checks() {
    const run = async (fn: () => Promise<unknown>) => {
      const t = Date.now();
      try { await withTimeout(fn(), 3000); return { ok: true, ms: Date.now() - t }; } catch (e: any) { return { ok: false, ms: Date.now() - t, error: String(e?.message ?? e).slice(0, 200) }; }
    };
    const [db, redis, files] = await Promise.all([
      run(() => this.prisma.$queryRaw`SELECT 1`),
      run(() => this.redis.ping()),
      run(() => storage().exists('__health__')),
    ]);
    const beat = await this.redis.get(WORKER_BEAT_KEY).catch(() => null);
    const workerAgeSec = beat ? Math.round((Date.now() - new Date(beat).getTime()) / 1000) : null;
    return { db, redis, storage: files, worker: { ok: workerAgeSec !== null && workerAgeSec < 180, lastBeatAgeSec: workerAgeSec } };
  }

  @Public() @SkipThrottle() @Get('health/ready')
  async ready(@Res() res: Response) {
    const c = await this.checks();
    const ok = c.db.ok && c.redis.ok && c.storage.ok;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'fail', ...c });
  }

  @Public() @SkipThrottle() @Get('metrics')
  async metrics(@Res() res: Response) {
    // METRICS_TOKEN (nếu đặt): Prometheus gửi kèm Authorization: Bearer <token>
    const want = process.env.METRICS_TOKEN;
    if (want) {
      const got = Buffer.from(String(res.req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
      const exp = Buffer.from(want);
      if (got.length !== exp.length || !timingSafeEqual(got, exp)) { res.status(401).send('unauthorized\n'); return; }
    }
    const c = await this.checks();
    const g: Gauge[] = [
      { name: 'lms_up', help: 'Thành phần trả lời được (1) hay không (0)', value: c.db.ok ? 1 : 0, labels: { component: 'database' } },
      { name: 'lms_up', help: '', value: c.redis.ok ? 1 : 0, labels: { component: 'valkey' } },
      { name: 'lms_up', help: '', value: c.storage.ok ? 1 : 0, labels: { component: 'storage' } },
      { name: 'lms_up', help: '', value: c.worker.ok ? 1 : 0, labels: { component: 'worker' } },
      { name: 'lms_worker_last_beat_age_seconds', help: 'Số giây từ nhịp sống cuối của worker (-1: chưa từng có)', value: c.worker.lastBeatAgeSec ?? -1 },
    ];
    if (c.db.ok) {
      const since = new Date(Date.now() - 10 * 60_000);
      const [pending, dead, stuck, awaiting, dup, invFailed, recon, pendingMedia] = await Promise.all([
        this.prisma.outboxEvent.count({ where: { processedAt: null, deadAt: null } }),
        this.prisma.outboxEvent.count({ where: { deadAt: { not: null }, processedAt: null } }),
        this.prisma.outboxEvent.count({ where: { processedAt: null, deadAt: null, createdAt: { lt: since } } }),
        this.prisma.order.count({ where: { method: 'BANK_TRANSFER', status: { in: ['PENDING', 'EXPIRED', 'CANCELLED'] }, transferClaimedById: { not: null } } }),
        this.prisma.order.count({ where: { status: 'PAID', duplicateOfCode: { not: null } } }),
        this.prisma.invoice.count({ where: { status: 'FAILED' } }),
        this.prisma.reconciliationRun.findFirst({ orderBy: { createdAt: 'desc' }, select: { mismatched: true } }),
        this.prisma.mediaAsset.count({ where: { status: { in: ['UPLOADED', 'PROCESSING'] } } }),
      ]);
      g.push(
        { name: 'lms_outbox_pending', help: 'Việc nền chưa xử lý xong', value: pending },
        { name: 'lms_outbox_dead', help: 'Việc nền lỗi hết số lần thử, chờ quản trị chạy lại', value: dead },
        { name: 'lms_outbox_stuck', help: 'Việc nền chờ quá 10 phút', value: stuck },
        { name: 'lms_transfers_awaiting_approval', help: 'Khoản chuyển khoản đã ghi nhận, chờ người thứ hai duyệt', value: awaiting },
        { name: 'lms_orders_duplicate_unrefunded', help: 'Đơn thu trùng chưa hoàn tiền', value: dup },
        { name: 'lms_invoices_failed', help: 'Hóa đơn xuất lỗi', value: invFailed },
        { name: 'lms_reconciliation_mismatched', help: 'Số giao dịch lệch ở lần đối soát VNPay gần nhất', value: recon?.mismatched ?? 0 },
        { name: 'lms_media_processing', help: 'Video đang chờ hoặc đang chuyển mã', value: pendingMedia },
      );
    }
    const backup = await this.redis.get(BACKUP_KEY).catch(() => null);
    g.push({ name: 'lms_backup_last_success_timestamp_seconds', help: 'Thời điểm sao lưu thành công gần nhất (0: chưa có)', value: backup ? Number(backup) : 0 });
    res.type('text/plain; version=0.0.4').send(renderMetrics(g));
  }
}
