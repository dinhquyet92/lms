/**
 * Ghi nhận thời gian xem video thật (vấn đề "tự bấm hoàn thành").
 *
 * Mỗi nhịp tiến độ gửi vị trí đang xem. Máy chủ so với nhịp trước của cùng người, cùng bài:
 * đoạn [vị trí trước, vị trí mới) chỉ được tính là đã xem khi khoảng tiến lên không vượt quá
 * thời gian thực đã trôi qua nhân tốc độ phát tối đa (cộng một chút sai số). Tua tới hay gửi nhịp dồn dập không được tính.
 * Đoạn đã xem lưu dạng bitmap, mỗi bit một giây: ở Valkey cho nhịp mới, ở PostgreSQL (LessonProgress.watchedMap) sau khi worker ghi xuống.
 */
export const MAX_RATE = 2; // tốc độ phát tối đa được tính (2x)
export const SLACK_SEC = 3; // sai số mạng và làm tròn giây
const TTL_SEC = 30 * 86400;

export const lastKey = (userId: string, lessonId: string) => `lms:w:last:${userId}:${lessonId}`;
export const mapKey = (userId: string, lessonId: string) => `lms:w:map:${userId}:${lessonId}`;

/** Đặt các bit [from, to) của bitmap (mở rộng nếu cần). */
export function setRange(map: Buffer, from: number, to: number): Buffer {
  const need = Math.ceil(to / 8);
  const out = map.length >= need ? Buffer.from(map) : Buffer.concat([map, Buffer.alloc(need - map.length)]);
  for (let i = from; i < to; i++) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** Hợp hai bitmap. */
export function orMaps(a?: Uint8Array | null, b?: Uint8Array | null): Buffer {
  const x = Buffer.from(a ?? []), y = Buffer.from(b ?? []);
  const out = Buffer.alloc(Math.max(x.length, y.length));
  for (let i = 0; i < out.length; i++) out[i] = (x[i] ?? 0) | (y[i] ?? 0);
  return out;
}

/** Số giây đã xem trong khoảng [0, durationSec). */
export function watchedSeconds(map: Uint8Array | null | undefined, durationSec: number): number {
  if (!map) return 0;
  let n = 0;
  for (let i = 0; i < durationSec; i++) if ((map[i >> 3] ?? 0) & (0x80 >> (i & 7))) n++;
  return n;
}

export const watchedPercent = (map: Uint8Array | null | undefined, durationSec: number) =>
  durationSec > 0 ? Math.min(100, Math.floor((watchedSeconds(map, durationSec) * 100) / durationSec)) : 100;

/** Phần đoạn được tính cho một nhịp (thuần, để kiểm thử đơn vị). */
export function creditFor(prev: { pos: number; at: number } | null, pos: number, at: number): [number, number] | null {
  if (!prev) return null;
  const dpos = pos - prev.pos;
  const dt = Math.max(0, (at - prev.at) / 1000);
  if (dpos <= 0 || dpos > dt * MAX_RATE + SLACK_SEC) return null;
  return [prev.pos, pos];
}

/** Ghi một nhịp. Trả về bitmap hiện có ở Valkey sau khi ghi. */
export async function recordWatch(redis: any, userId: string, lessonId: string, positionSec: number, durationSec: number, now = Date.now()): Promise<Buffer> {
  const pos = Math.max(0, Math.min(Math.floor(positionSec), durationSec || Math.floor(positionSec)));
  const [rawPrev, rawMap] = await Promise.all([redis.get(lastKey(userId, lessonId)), redis.getBuffer(mapKey(userId, lessonId))]);
  let prev: { pos: number; at: number } | null = null;
  if (rawPrev) { const [p, t] = String(rawPrev).split(':').map(Number); if (Number.isFinite(p) && Number.isFinite(t)) prev = { pos: p, at: t }; }
  let map: Buffer = rawMap ?? Buffer.alloc(0);
  const range = creditFor(prev, pos, now);
  const m = redis.multi().set(lastKey(userId, lessonId), `${pos}:${now}`, 'EX', 3600);
  if (range) { map = setRange(map, range[0], range[1]); m.set(mapKey(userId, lessonId), map, 'EX', TTL_SEC); }
  await m.exec();
  return map;
}

/** Bitmap đầy đủ: phần đã ghi xuống PostgreSQL hợp với phần còn ở Valkey. */
export async function fullMap(redis: any, dbMap: Uint8Array | null | undefined, userId: string, lessonId: string) {
  const r = await redis.getBuffer(mapKey(userId, lessonId)).catch(() => null);
  return orMaps(dbMap, r);
}
