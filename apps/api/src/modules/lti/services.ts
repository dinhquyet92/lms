import { SignJWT } from 'jose';
import { newId } from '../../common/ids.js';
import { toolKey } from '../../common/tool-key.js';
import { allLessons, type VContent } from '../catalog/version.js';
import { bestScores, weightedGrade } from '../assessment/gradebook.js';
import { SCOPES } from './claims.js';
import { platformHosts, safeFetch } from '../../common/outbound.js';

/** Số lần gửi điểm lỗi liên tiếp tối đa trước khi dừng hẳn (quản trị đồng bộ lại để thử tiếp). */
const MAX_FAILURES = 10;

const tokenCache = new Map<string, { token: string; exp: number }>();

/** Xin access token dịch vụ của nền tảng (OAuth 2 client_credentials, xác thực bằng JWT ký bằng khóa công cụ). */
export async function platformToken(prisma: any, p: any, scopes: string[]) {
  const ck = `${p.id}|${scopes.sort().join(' ')}`;
  const hit = tokenCache.get(ck);
  if (hit && hit.exp > Date.now() + 30_000) return hit.token;
  const k = await toolKey(prisma, 'lti');
  const assertion = await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: k.kid })
    .setIssuer(p.clientId).setSubject(p.clientId).setAudience(p.authTokenUrl).setIssuedAt().setExpirationTime('5m').setJti(newId()).sign(k.privateKey);
  const r = await safeFetch(p.authTokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion, scope: scopes.join(' ') }),
  }, platformHosts(p));
  if (!r.ok) throw new Error(`Nền tảng từ chối cấp token (${r.status})`);
  const j: any = await r.json();
  tokenCache.set(ck, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  return j.access_token as string;
}

/** Lấy (hoặc tạo) cột điểm trên nền tảng cho liên kết. */
async function lineItem(prisma: any, p: any, link: any) {
  if (link.lineItemUrl) return link.lineItemUrl as string;
  if (!link.lineItemsUrl || !link.agsScopes.includes(SCOPES.lineitem)) return null;
  const tok = await platformToken(prisma, p, [SCOPES.lineitem]);
  const hosts = platformHosts(p);
  const r = await safeFetch(link.lineItemsUrl, {
    method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/vnd.ims.lis.v2.lineitem+json', accept: 'application/vnd.ims.lis.v2.lineitem+json' },
    body: JSON.stringify({ scoreMaximum: 100, label: link.title ?? 'Điểm khóa học', resourceLinkId: link.resourceLinkId, tag: 'lms-course-grade' }), signal: AbortSignal.timeout(15_000),
  }, hosts);
  if (!r.ok) throw new Error(`Không tạo được cột điểm (${r.status})`);
  const li: any = await r.json();
  // Cột điểm nền tảng trả về cũng phải nằm trên máy của nền tảng
  try { if (!hosts.includes(new URL(String(li.id)).hostname.toLowerCase())) throw new Error(); } catch { throw new Error('Cột điểm nền tảng trả về nằm ngoài nền tảng'); }
  await prisma.ltiLink.update({ where: { id: link.id }, data: { lineItemUrl: li.id } });
  link.lineItemUrl = li.id; // các người học sau trong cùng lượt dùng lại cột này
  return li.id as string;
}

/**
 * Gửi điểm về nền tảng (LTI AGS): điểm tổng có trọng số và trạng thái hoàn thành khóa, chỉ khi có thay đổi.
 * Worker gọi định kỳ.
 */
export async function syncLtiGrades(prisma: any, log: { warn: (m: string) => void } = console) {
  const links = await prisma.ltiLink.findMany({ where: { OR: [{ lineItemUrl: { not: null } }, { lineItemsUrl: { not: null } }] } });
  let sent = 0;
  for (const link of links) {
    if (!link.agsScopes.includes(SCOPES.score)) continue;
    const p = await prisma.ltiPlatform.findUnique({ where: { id: link.platformId } });
    const c = await prisma.course.findUnique({ where: { id: link.courseId } });
    if (!p?.active || !c?.publishedVersionId) continue;
    const content = (await prisma.courseVersion.findUnique({ where: { id: c.publishedVersionId } })).content as VContent;
    const lessons = allLessons(content).map((l) => l.id);
    // Người gửi lỗi liên tiếp được thử lại giãn dần (1, 2, 4... phút, tối đa 6 giờ), dừng sau 10 lần cho tới khi quản trị đồng bộ lại
    const rows = await prisma.ltiGrade.findMany({ where: { linkId: link.id, failures: { lt: MAX_FAILURES }, OR: [{ retryAt: null }, { retryAt: { lte: new Date() } }] } });
    if (!rows.length) continue;
    const scores = await bestScores(prisma, rows.map((r: any) => r.userId), lessons);
    const prog = await prisma.lessonProgress.groupBy({ by: ['userId'], where: { userId: { in: rows.map((r: any) => r.userId) }, lessonId: { in: lessons }, completedAt: { not: null } }, _count: { _all: true } });
    for (const r of rows) {
      const g = weightedGrade(content, scores.get(r.userId));
      const done = ((prog as any[]).find((x) => x.userId === r.userId)?._count._all ?? 0) >= lessons.length;
      // Khóa không có bài tính điểm: điểm theo tỉ lệ bài đã học
      const n = (prog as any[]).find((x) => x.userId === r.userId)?._count._all ?? 0;
      const score = g.percent ?? (lessons.length ? Math.round((n / lessons.length) * 100) : 0);
      if (score === r.lastScore && done === r.lastDone) continue;
      try {
        const li = await lineItem(prisma, p, link);
        if (!li) continue;
        const tok = await platformToken(prisma, p, [SCOPES.score]);
        const url = li.includes('?') ? li.replace('?', '/scores?') : `${li.replace(/\/$/, '')}/scores`;
        const resp = await safeFetch(url, {
          method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/vnd.ims.lis.v1.score+json' }, signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({ userId: r.sub, scoreGiven: score, scoreMaximum: 100, activityProgress: done ? 'Completed' : 'InProgress', gradingProgress: done ? 'FullyGraded' : 'Pending', timestamp: new Date().toISOString() }),
        }, platformHosts(p));
        if (!resp.ok) throw new Error(`Nền tảng từ chối điểm (${resp.status})`);
        await prisma.ltiGrade.update({ where: { linkId_userId: { linkId: link.id, userId: r.userId } }, data: { lastScore: score, lastDone: done, sentAt: new Date(), error: null, failures: 0, retryAt: null } });
        sent++;
      } catch (e: any) {
        const failures = (r.failures ?? 0) + 1;
        const waitMs = Math.min(6 * 3600_000, 60_000 * 2 ** (failures - 1));
        await prisma.ltiGrade.update({ where: { linkId_userId: { linkId: link.id, userId: r.userId } }, data: { error: String(e.message).slice(0, 300), failures, retryAt: new Date(Date.now() + waitMs) } });
        log.warn(`LTI AGS: ${e.message}`);
      }
    }
  }
  return sent;
}
