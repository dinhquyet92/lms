import { sealMediaKey } from '../common/media-crypto.js';
import { Logger } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { PrismaService } from '../common/prisma.service.js';
import type { EnrollmentService } from '../modules/enrollment/enrollment.service.js';
import { newId } from '../common/ids.js';
import { formatVnd } from '../common/money.js';
import { emailSender } from '../adapters/email.js';
import { buildInvoiceInput, invoiceIssueAt, invoiceProvider, invoicesDisabled } from '../adapters/invoice.js';
import { storage } from '../adapters/storage.js';
import { cleanMediaError, transcodeToHls } from '../modules/media/transcode.js';
import { renderCertificate } from '../modules/certificates/pdf.js';
import { allLessons, type VContent } from '../modules/catalog/version.js';
import { HB_USERS, hbKey } from '../common/redis.service.js';
import { mapKey, orMaps } from '../modules/learning/watch.js';

const log = new Logger('Worker');
const web = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';

/**
 * Mỗi bộ xử lý chạy đúng một lần cho mỗi sự kiện nhờ bảng ProcessedEvent
 * (ghi cùng giao dịch với tác dụng của nó), nên hàng đợi gửi lặp cũng không sinh trùng.
 */
async function once(prisma: PrismaService, eventId: string, handler: string, fn: (tx: any) => Promise<void>, timeout = 15_000) {
  await prisma.$transaction(async (tx) => {
    const done = await tx.processedEvent.findUnique({ where: { eventId_handler: { eventId, handler } } });
    if (done) return;
    await fn(tx);
    await tx.processedEvent.create({ data: { eventId, handler } });
  }, { timeout });
}

const send = (tx: any, to: string, subject: string, text: string) => emailSender().send({ to, subject, text }, tx);

/** Billing: xuất hóa đơn điện tử qua adapter. Lỗi nhà cung cấp thì ghi FAILED để xử lý lại, không chặn việc khác. */
export async function issueInvoice(prisma: PrismaService, orderId: string) {
  const o = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, user: true, invoice: true } });
  if (o.invoice?.status === 'ISSUED' || o.totalVnd === 0n) return;
  // Đơn đã hoàn tiền hay hủy trước khi tới lượt xuất hóa đơn: không xuất
  if (o.status !== 'PAID') return;
  if (invoicesDisabled()) return;
  const p = invoiceProvider();
  const input = buildInvoiceInput(o);
  const base = {
    orderId, provider: p.name, buyerName: input.buyerName, buyerTaxCode: o.buyerTaxCode, totalVnd: o.totalVnd, discountVnd: o.discountVnd,
    vatRate: input.vatRate, amountBeforeVatVnd: input.amountBeforeVatVnd, vatVnd: input.vatVnd,
    lines: input.lines.map((l) => ({ ...l, amountVnd: String(l.amountVnd) })),
  };
  try {
    const r = await p.issue(input, prisma);
    await prisma.invoice.upsert({ where: { orderId }, update: { ...base, status: 'ISSUED', number: r.number, lookupCode: r.lookupCode, issuedAt: new Date(), error: null },
      create: { id: newId(), ...base, status: 'ISSUED', number: r.number, lookupCode: r.lookupCode, issuedAt: new Date() } });
    log.log(`[Billing] Đã xuất hóa đơn ${r.number} cho đơn ${o.code}`);
    // Đơn bị hoàn tiền trong lúc đang xuất hóa đơn: hủy luôn hóa đơn vừa xuất
    const after = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, refundReason: true } });
    if (after?.status === 'REFUNDED') await cancelInvoice(prisma, orderId, `Hoàn tiền đơn ${o.code}: ${after.refundReason ?? ''}`);
  } catch (e: any) {
    await prisma.invoice.upsert({ where: { orderId }, update: { status: 'FAILED', error: String(e.message).slice(0, 500) },
      create: { id: newId(), ...base, status: 'FAILED', error: String(e.message).slice(0, 500) } });
    throw e;
  }
}

/**
 * Hoàn tiền: hóa đơn đã xuất được gửi yêu cầu hủy hoặc điều chỉnh tới nhà cung cấp; hóa đơn chưa xuất
 * (đang chờ, lỗi) thì đóng lại để không xuất nữa.
 */
export async function cancelInvoice(prisma: PrismaService, orderId: string, reason: string) {
  const inv = await prisma.invoice.findUnique({ where: { orderId }, include: { order: { select: { code: true } } } });
  if (!inv || inv.status === 'CANCELLED') return;
  if (inv.status === 'ISSUED' && inv.number) await invoiceProvider().cancel({ number: inv.number, orderCode: inv.order.code, reason }, prisma);
  await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.slice(0, 300) } });
  log.log(`[Billing] Đã hủy hóa đơn ${inv.number ?? '(chưa xuất)'} của đơn ${inv.order.code}`);
}

export async function handleEvent(prisma: PrismaService, enroll: EnrollmentService, ev: { id: string; type: string; payload: any }) {
  if (ev.type === 'OrderPaid') {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: ev.payload.orderId }, include: { items: true, user: true } });
    await once(prisma, ev.id, 'enrollment.grant', async (tx) => {
      // Khóa dòng đơn rồi xem lại trạng thái: nếu đơn đã bị hoàn tiền (hay hủy) trước khi worker kịp chạy thì không cấp quyền.
      // Hoàn tiền khóa cùng dòng này nên hai việc không chen nhau.
      const [cur] = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "Order" WHERE id = ${order.id}::uuid FOR UPDATE`;
      if (cur?.status !== 'PAID') {
        log.warn(`OrderPaid ${order.code}: đơn đang ở trạng thái ${cur?.status ?? 'không rõ'}, không cấp quyền học`);
        return;
      }
      for (const it of order.items) {
        await enroll.grant({ userId: order.userId, courseId: it.courseId, orgId: order.orgId, source: 'PURCHASE', sourceRef: order.code }, tx);
      }
    });
    await once(prisma, ev.id, 'notification.order_paid', (tx) =>
      send(tx, order.user.email, `Xác nhận thanh toán đơn ${order.code}`,
        `Cảm ơn bạn đã mua "${order.items.map((i) => i.titleSnapshot).join(', ')}".\nSố tiền: ${formatVnd(order.totalVnd)}.\nVào học: ${web()}/my-learning`));
    if (invoiceIssueAt() === 'payment') await once(prisma, ev.id, 'billing.invoice', () => issueInvoice(prisma, order.id), 30_000);
    log.log(`OrderPaid ${order.code}: đã cấp quyền học và gửi email`);
    return;
  }
  if (ev.type === 'OrderRefunded') {
    const o = await prisma.order.findUniqueOrThrow({ where: { id: ev.payload.orderId }, include: { user: true, items: true } });
    // Thu hồi chứng chỉ của các khóa trong đơn khi người học không còn quyền học khóa đó từ nguồn khác
    await once(prisma, ev.id, 'certificate.revoke', async (tx) => {
      const now = new Date();
      for (const it of o.items) {
        const other = await tx.enrollment.count({ where: { userId: o.userId, courseId: it.courseId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
        if (other) continue;
        await tx.certificate.updateMany({ where: { userId: o.userId, courseId: it.courseId, revokedAt: null }, data: { revokedAt: now, revokeReason: `Hoàn tiền đơn ${o.code}` } });
      }
    });
    await once(prisma, ev.id, 'notification.refund', (tx) =>
      send(tx, o.user.email, `Đơn ${o.code} đã được hoàn tiền`, `Đơn "${o.items.map((i) => i.titleSnapshot).join(', ')}" đã được hoàn ${formatVnd(o.totalVnd)}. Quyền học từ đơn này đã kết thúc, chứng chỉ của khóa (nếu có) bị thu hồi.\nLý do: ${o.refundReason ?? ''}`));
    await once(prisma, ev.id, 'billing.invoice_cancel', () => cancelInvoice(prisma, o.id, `Hoàn tiền đơn ${o.code}: ${o.refundReason ?? ''}`), 30_000);
    return;
  }
  if (ev.type === 'EmailRequested') {
    await once(prisma, ev.id, 'notification.email', (tx) => send(tx, ev.payload.to, ev.payload.subject, ev.payload.body));
    return;
  }
  if (ev.type === 'MediaUploaded') {
    await processMedia(prisma, ev.payload.assetId);
    return;
  }
  if (ev.type === 'CourseCompleted') {
    await issueCertificate(prisma, ev.payload.userId, ev.payload.courseId);
    return;
  }
  log.warn(`Sự kiện không có bộ xử lý: ${ev.type}`);
}

/** Chuyển mã video vừa tải lên; xong thì gắn vào các bài đang dùng video này (bản nháp). */
export async function processMedia(prisma: PrismaService, assetId: string) {
  const a = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
  if (a.status === 'READY') return;
  await prisma.mediaAsset.update({ where: { id: assetId }, data: { status: 'PROCESSING', error: null } });
  try {
    const hlsKey = `hls/${assetId}`;
    const r = await transcodeToHls(storage(), a.originalKey, hlsKey);
    await prisma.mediaAsset.update({
      where: { id: assetId },
      data: { status: 'READY', hlsKey, encKey: new Uint8Array(sealMediaKey(r.key)), durationSec: r.durationSec, renditions: r.renditions },
    });
    const lessons = await prisma.lesson.findMany({ where: { mediaAssetId: assetId }, include: { section: true } });
    for (const l of lessons) {
      await prisma.lesson.update({ where: { id: l.id }, data: { mediaKey: hlsKey, durationSec: r.durationSec } });
      await prisma.course.update({ where: { id: l.section.courseId }, data: { hasDraftChanges: true } });
    }
    log.log(`[Media] ${a.filename}: xong ${r.renditions.join(', ')}, ${r.durationSec} giây`);
  } catch (e: any) {
    await prisma.mediaAsset.update({ where: { id: assetId }, data: { status: 'FAILED', error: cleanMediaError(e) } });
    log.error(`[Media] ${a.filename} lỗi: ${e.message}`);
  }
}

const certCode = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => A[randomInt(A.length)]).join('');
  return `LMS-${part()}-${part()}`;
};

/** Cấp chứng chỉ: nội dung chụp lại lúc cấp (đổi tên khóa sau này không ảnh hưởng). */
export async function issueCertificate(prisma: PrismaService, userId: string, courseId: string) {
  let cert = await prisma.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const course = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, include: { versions: true } });
  if (!cert) {
    const v = course.versions.find((x) => x.id === course.publishedVersionId);
    const totalSec = v ? allLessons(v.content as unknown as VContent).reduce((s, l) => s + l.durationSec, 0) : 0;
    cert = await prisma.certificate.create({
      data: {
        id: newId(), code: certCode(), userId, courseId,
        snapshot: { learnerName: user.fullName, courseTitle: course.title, courseSlug: course.slug, instructor: course.instructor, hours: Math.max(1, Math.round(totalSec / 3600)) },
      },
    });
    await send(prisma, user.email, `Chúc mừng! Bạn đã hoàn thành "${course.title}"`,
      `Bạn đã hoàn thành khóa học và nhận chứng chỉ mã ${cert.code}.\nXem và tải chứng chỉ: ${web()}/certificates/${cert.code}`);
    log.log(`[Certificate] Cấp ${cert.code} cho ${user.email}`);
  } else if (cert.revokedAt) {
    // Đã thu hồi (hoàn tiền) rồi học lại và hoàn thành: chứng chỉ có hiệu lực lại, giữ mã cũ
    cert = await prisma.certificate.update({ where: { id: cert.id }, data: { revokedAt: null, revokeReason: null } });
    log.log(`[Certificate] ${cert.code} có hiệu lực lại`);
  }
  if (!cert.pdfKey) {
    const s = cert.snapshot as any;
    const pdf = await renderCertificate({ code: cert.code, learnerName: s.learnerName, courseTitle: s.courseTitle, instructor: s.instructor, hours: s.hours, issuedAt: cert.issuedAt, verifyUrl: `${web()}/certificates/${cert.code}` });
    const key = `certificates/${cert.code}.pdf`;
    await storage().put(key, pdf, 'application/pdf');
    await prisma.certificate.update({ where: { id: cert.id }, data: { pdfKey: key } });
  }
  // Hóa đơn theo thời điểm hoàn thành dịch vụ (nếu cấu hình như vậy)
  if (invoiceIssueAt() === 'completion') {
    const orders = await prisma.order.findMany({ where: { userId, status: 'PAID', items: { some: { courseId } } } });
    for (const o of orders) await issueInvoice(prisma, o.id).catch((e) => log.error(e.message));
  }
}

/** Ghi nhịp tiến độ từ Valkey xuống PostgreSQL theo lô. */
export async function flushHeartbeats(prisma: PrismaService, redis: any) {
  let n = 0;
  for (;;) {
    const users: string[] = await redis.spop(HB_USERS, 200);
    if (!users?.length) break;
    for (const userId of users) {
      const key = hbKey(userId);
      const [[, data]] = await redis.multi().hgetall(key).del(key).exec();
      const rows = Object.entries(data as Record<string, string>);
      for (const [lessonId, pos] of rows) {
        // Các giây đã xem: hợp phần ở Valkey vào phần đã có trong PostgreSQL (không bao giờ làm mất phần đã ghi)
        const rmap: Buffer | null = await redis.getBuffer(mapKey(userId, lessonId));
        const cur = rmap ? await prisma.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId } }, select: { watchedMap: true } }) : null;
        const watched = rmap ? { watchedMap: new Uint8Array(orMaps(cur?.watchedMap, rmap)) } : {};
        await prisma.lessonProgress.upsert({
          where: { userId_lessonId: { userId, lessonId } }, update: { positionSec: Number(pos), ...watched }, create: { userId, lessonId, positionSec: Number(pos), ...watched },
        });
        n++;
      }
    }
  }
  if (n) log.log(`Đã ghi ${n} vị trí xem từ Valkey xuống PostgreSQL`);
  return n;
}

/** Hết hạn hợp đồng: chuyển dự án sang EXPIRED. Quyền học tự hết hạn nhờ expiresAt. */
export async function expireProjects(prisma: PrismaService) {
  const r = await prisma.project.updateMany({ where: { status: 'ACTIVE', endsAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
  if (r.count) log.log(`Đã chuyển ${r.count} dự án sang hết hạn`);
}

/**
 * Video chuyển mã bằng bản cũ có khóa giải mã nằm cạnh file video (<hlsKey>/enc.key).
 * Chuyển khóa đó vào cơ sở dữ liệu (đã mã hóa bằng khóa chủ) rồi xóa khỏi kho file. Chạy mỗi lần worker khởi động.
 */
export async function migrateLegacyMediaKeys(prisma: PrismaService) {
  const assets = await prisma.mediaAsset.findMany({ where: { hlsKey: { not: null }, encKey: null }, select: { id: true, hlsKey: true, filename: true } });
  for (const a of assets) {
    const legacy = `${a.hlsKey}/enc.key`;
    try {
      if (!(await storage().exists(legacy))) continue;
      const raw = await storage().getBuffer(legacy);
      await prisma.mediaAsset.update({ where: { id: a.id }, data: { encKey: new Uint8Array(sealMediaKey(raw)) } });
      await storage().remove(legacy);
      log.log(`[Media] ${a.filename}: đã chuyển khóa giải mã vào cơ sở dữ liệu`);
    } catch (e: any) {
      log.error(`[Media] ${a.filename}: chưa chuyển được khóa giải mã: ${e.message}`);
    }
  }
}

/** Lượt tải thẳng lên kho bỏ dở quá 24 giờ (trình duyệt đóng giữa chừng): xóa bản ghi và phần file đã lên kho. */
export async function cleanStaleUploads(prisma: PrismaService) {
  const stale = await prisma.mediaAsset.findMany({ where: { status: 'PENDING_UPLOAD', createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } }, take: 200 });
  for (const a of stale) {
    if (await prisma.lesson.count({ where: { mediaAssetId: a.id } })) continue;
    await storage().remove(a.originalKey).catch(() => {});
    await prisma.mediaAsset.deleteMany({ where: { id: a.id, status: 'PENDING_UPLOAD' } });
  }
  if (stale.length) log.log(`[Media] Dọn ${stale.length} lượt tải lên bỏ dở`);
}
