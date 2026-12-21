import { randomBytes } from 'node:crypto';
import type { RedisService } from '../../common/redis.service.js';

/** Phiên cmi5 (một lần mở AU), giữ trong Valkey. */
export interface Cmi5Session {
  u: string; l: string; c: string; k: string; v: string | null; reg: string; sid: string; activityId: string; actorKey: string; actor: any;
  title: string; moveOn: string; mastery: number | null; graded: boolean; passPercent: number; ended?: boolean;
}
const FETCH = (code: string) => `lms:cmi5:fetch:${code}`;
const AUTH = (tok: string) => `lms:cmi5:auth:${tok}`;

/** Mã fetch dùng một lần, hết hạn 10 phút (cmi5 mục 8.2.3). */
export async function newFetchCode(redis: RedisService, s: Cmi5Session) {
  const code = randomBytes(24).toString('base64url');
  await redis.set(FETCH(code), JSON.stringify(s), 'EX', 600);
  return code;
}
/** Đổi mã fetch lấy auth-token. Lần thứ hai trả null (mã đã dùng). */
export async function redeemFetch(redis: RedisService, code: string) {
  const raw = await redis.getdel(FETCH(code));
  if (!raw) return null;
  const token = randomBytes(32).toString('base64');
  await redis.set(AUTH(token), raw, 'EX', 12 * 3600);
  return token;
}
export async function sessionByToken(redis: RedisService, token: string): Promise<Cmi5Session | null> {
  if (!token || token.length > 200) return null;
  const raw = await redis.get(AUTH(token));
  return raw ? JSON.parse(raw) : null;
}
export async function saveSession(redis: RedisService, token: string, s: Cmi5Session) {
  await redis.set(AUTH(token), JSON.stringify(s), 'KEEPTTL');
}
