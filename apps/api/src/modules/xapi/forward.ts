import { toStatement } from '../../common/learning-record.js';

/**
 * Chuyển nhật ký học tập sang một LRS bên ngoài (Learning Locker, Veracity, SCORM Cloud...).
 * Cấu hình: XAPI_FORWARD_ENDPOINT (kết thúc bằng /), XAPI_FORWARD_KEY, XAPI_FORWARD_SECRET.
 * Gửi theo lô 100 statement; lỗi thì giữ lại để lần sau gửi tiếp (id statement giữ nguyên nên gửi lại không trùng).
 */
export async function forwardXapi(prisma: any, log: { warn: (m: string) => void } = console) {
  const ep = process.env.XAPI_FORWARD_ENDPOINT?.replace(/\/?$/, '/');
  if (!ep) return 0;
  const auth = 'Basic ' + Buffer.from(`${process.env.XAPI_FORWARD_KEY ?? ''}:${process.env.XAPI_FORWARD_SECRET ?? ''}`).toString('base64');
  let sent = 0;
  for (let round = 0; round < 10; round++) {
    const evs = await prisma.learningEvent.findMany({ where: { forwardedAt: null }, orderBy: { createdAt: 'asc' }, take: 100 });
    const ext = evs.length < 100 ? await prisma.xapiStatement.findMany({ where: { forwardedAt: null }, orderBy: { stored: 'asc' }, take: 100 - evs.length }) : [];
    if (!evs.length && !ext.length) break;
    const users = await prisma.user.findMany({ where: { id: { in: [...new Set(evs.map((e: any) => e.userId))] } }, select: { id: true, fullName: true } });
    const body = [
      ...evs.map((e: any) => toStatement(e, users.find((u: any) => u.id === e.userId)?.fullName ?? null)),
      ...ext.map((x: any) => ({ ...x.statement, stored: undefined, authority: undefined })),
    ].map((s) => { const { stored, authority, ...rest } = s as any; void stored; void authority; return rest; });
    const r = await fetch(`${ep}statements`, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json', 'x-experience-api-version': '1.0.3' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as any);
    // 409: LRS đã có các id này (đã gửi trước đó) cũng coi là xong
    if (!r.ok && r.status !== 409) { log.warn(`Chuyển xAPI lỗi ${r.status}: ${(await r.text()).slice(0, 200)}`); break; }
    const now = new Date();
    if (evs.length) await prisma.learningEvent.updateMany({ where: { id: { in: evs.map((e: any) => e.id) } }, data: { forwardedAt: now } });
    if (ext.length) await prisma.xapiStatement.updateMany({ where: { id: { in: ext.map((e: any) => e.id) } }, data: { forwardedAt: now } });
    sent += body.length;
  }
  return sent;
}
