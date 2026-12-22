import type { PrismaService, Tx } from '../../common/prisma.service.js';
import { toStatement } from '../../common/learning-record.js';

/**
 * Quyền dữ liệu cá nhân (Luật Bảo vệ dữ liệu cá nhân 91/2025): một chỗ duy nhất biết mọi bảng có dữ liệu
 * của một người, dùng cho cả xuất dữ liệu và xóa (ẩn danh hóa). Thêm bảng mới có userId hay email thì thêm vào đây.
 *
 * Giữ lại khi xóa: đơn hàng, thanh toán, hóa đơn (chứng từ kế toán phải lưu 10 năm), gắn với tài khoản đã ẩn danh;
 * nội dung bài thảo luận (người khác đã trả lời vào), tên tác giả đổi thành "Người dùng đã xóa".
 */
export const DELETED_NAME = 'Người dùng đã xóa';
export const deletedEmail = (userId: string) => `deleted-${userId}@deleted.invalid`;

/** Khóa actor xAPI của người học: tài khoản trên trang học (gói cmi5, nhật ký học tập) và email (LRS bên ngoài gửi vào). */
const actorKeyFilters = (userId: string, email: string) => [
  { userId },
  { agentKey: { endsWith: `|${userId}` } },
  { agentKey: `mbox:mailto:${email.toLowerCase()}` },
];

export async function collectUserData(prisma: PrismaService, userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, fullName: true, role: true, createdAt: true, emailVerifiedAt: true, totpEnabledAt: true, extraTimePercent: true, org: { select: { name: true } } },
  });
  const [sessions, enrollments, orders, progress, notes, posts, certificates, attempts, submissions, appeals, packageAttempts,
    learningEvents, xapi, ltiAccounts, projectMemberships, dataRequests, emails, activity] = await Promise.all([
    prisma.session.findMany({ where: { userId }, select: { userAgent: true, createdAt: true, lastSeenAt: true, expiresAt: true, ssoSub: true } }),
    prisma.enrollment.findMany({ where: { userId }, include: { course: { select: { title: true } } } }),
    prisma.order.findMany({ where: { userId }, include: { items: true, payments: { omit: { raw: true } }, invoice: true } }),
    prisma.lessonProgress.findMany({ where: { userId }, omit: { watchedMap: true } }),
    prisma.lessonNote.findMany({ where: { userId } }),
    prisma.discussion.findMany({ where: { userId } }),
    prisma.certificate.findMany({ where: { userId } }),
    prisma.attempt.findMany({ where: { userId }, select: { lessonId: true, courseId: true, startedAt: true, submittedAt: true, answers: true, scorePercent: true, passed: true, feedback: true } }),
    prisma.submission.findMany({ where: { userId }, select: { lessonId: true, courseId: true, text: true, files: true, status: true, scorePercent: true, passed: true, feedback: true, submittedAt: true, gradedAt: true } }),
    prisma.gradeAppeal.findMany({ where: { userId }, select: { lessonId: true, courseId: true, itemType: true, reason: true, status: true, response: true, oldScore: true, newScore: true, createdAt: true, resolvedAt: true } }),
    prisma.packageAttempt.findMany({ where: { userId }, select: { lessonId: true, courseId: true, cmi: true, completion: true, success: true, scorePercent: true, totalSec: true, sessions: true, createdAt: true, updatedAt: true } }),
    prisma.learningEvent.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
    prisma.xapiStatement.findMany({ where: { OR: actorKeyFilters(userId, user.email) }, select: { statement: true, stored: true }, orderBy: { stored: 'asc' }, take: 20_000 }),
    prisma.ltiUser.findMany({ where: { userId }, select: { sub: true, createdAt: true, platformId: true } }),
    prisma.projectMember.findMany({ where: { userId }, select: { email: true, fullName: true, status: true, project: { select: { name: true } } } }),
    prisma.dataRequest.findMany({ where: { userId }, select: { kind: true, status: true, createdAt: true, completedAt: true } }),
    prisma.outgoingEmail.findMany({ where: { to: user.email }, select: { subject: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
    prisma.auditLog.findMany({ where: { actorId: userId }, select: { action: true, entity: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const ssoAccounts = await prisma.externalIdentity.findMany({ where: { userId }, select: { issuer: true, subject: true, email: true, createdAt: true, lastLoginAt: true } });
  const platforms = await prisma.ltiPlatform.findMany({ where: { id: { in: ltiAccounts.map((a) => a.platformId) } }, select: { id: true, name: true } });
  return {
    exportedAt: new Date(), user, ssoAccounts, sessions, enrollments, orders, progress, notes, posts, certificates, attempts, submissions, gradeAppeals: appeals, packageAttempts,
    learningRecords: learningEvents.map((e) => toStatement(e, user.fullName)),
    xapiStatements: xapi.map((x) => ({ stored: x.stored, statement: x.statement })),
    ltiAccounts: ltiAccounts.map((a) => ({ platform: platforms.find((p) => p.id === a.platformId)?.name ?? '', sub: a.sub, createdAt: a.createdAt })),
    projectMemberships, dataRequests, emailsSent: emails, activity,
  };
}

/**
 * Xóa dữ liệu cá nhân: ẩn danh hóa tài khoản và xóa dữ liệu học tập gắn với người đó.
 * Trả về các tệp trong kho file cần xóa sau khi giao dịch xong (bài nộp, PDF chứng chỉ).
 */
export async function anonymizeUser(tx: Tx, userId: string): Promise<{ files: string[] }> {
  const u = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  const files: string[] = [];
  for (const s of await tx.submission.findMany({ where: { userId }, select: { files: true } })) {
    for (const f of (s.files as any[]) ?? []) if (typeof f?.key === 'string') files.push(f.key);
  }
  for (const c of await tx.certificate.findMany({ where: { userId }, select: { pdfKey: true } })) if (c.pdfKey) files.push(c.pdfKey);

  const xf = actorKeyFilters(userId, u.email);
  await tx.xapiStatement.deleteMany({ where: { OR: xf } });
  await tx.xapiDocument.deleteMany({ where: { OR: xf.slice(1) as any } });
  await tx.session.deleteMany({ where: { userId } });
  await tx.externalIdentity.deleteMany({ where: { userId } });
  await tx.lessonNote.deleteMany({ where: { userId } });
  await tx.learningEvent.deleteMany({ where: { userId } });
  await tx.gradeAppeal.deleteMany({ where: { userId } });
  await tx.attempt.deleteMany({ where: { userId } });
  await tx.submission.deleteMany({ where: { userId } });
  await tx.packageAttempt.deleteMany({ where: { userId } });
  await tx.lessonProgress.deleteMany({ where: { userId } });
  // Chứng chỉ và huy hiệu số mang tên thật: thu hồi (trang xác minh báo không tìm thấy)
  await tx.certificate.deleteMany({ where: { userId } });
  // Tài khoản trên Moodle, Canvas: bỏ liên kết, lần mở sau qua LTI là một tài khoản mới
  await tx.ltiGrade.deleteMany({ where: { userId } });
  await tx.ltiUser.deleteMany({ where: { userId } });
  await tx.outgoingEmail.deleteMany({ where: { to: u.email } });
  await tx.enrollment.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  await tx.discussion.updateMany({ where: { userId }, data: { authorName: DELETED_NAME } });
  await tx.projectMember.updateMany({ where: { userId }, data: { email: deletedEmail(userId), fullName: '', status: 'REMOVED' } });
  await tx.dataRequest.updateMany({ where: { userId }, data: { email: deletedEmail(userId) } });
  // Nhật ký kiểm toán chỉ cho sửa trong giao dịch có cờ này (trigger trong CSDL chặn mọi sửa, xóa khác)
  await tx.$executeRaw`SELECT set_config('lms.audit_redact', 'on', true)`;
  await tx.auditLog.updateMany({ where: { actorId: userId }, data: { actorEmail: deletedEmail(userId) } });
  // Nhật ký về người này có thể ghi email (thu hồi tài khoản, đặt lại 2FA...): bỏ trường email, giữ hành động
  await tx.$executeRaw`UPDATE "AuditLog" SET data = data - 'email' WHERE "entityId" = ${userId} AND data ? 'email'`;
  await tx.user.update({
    where: { id: userId },
    data: {
      email: deletedEmail(userId), fullName: DELETED_NAME, passwordHash: null, setupTokenHash: null, setupTokenExpiresAt: null,
      emailVerifyTokenHash: null, totpSecret: null, totpEnabledAt: null, totpLastStep: null, deletedAt: new Date(),
    },
  });
  return { files };
}
