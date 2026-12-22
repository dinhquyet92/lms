import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';

/**
 * Bộ đếm giới hạn yêu cầu đặt trong Valkey (Redis): mọi tiến trình API dùng chung một bộ đếm,
 * khởi động lại không xóa số đếm. Một lệnh Lua để đếm, đặt hạn và chặn trong một bước.
 */
const LUA = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
local b = redis.call('PTTL', KEYS[2])
if b > 0 then return {c, ttl, 1, b} end
if c > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  return {c, ttl, 1, tonumber(ARGV[3])}
end
return {c, ttl, 0, 0}`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  private r: Redis | null = null;
  private get redis() {
    return (this.r ??= new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: 2, enableOfflineQueue: true }));
  }
  async increment(key: string, ttl: number, limit: number, blockDuration: number, name: string) {
    const k = `lms:rl:${name}:${key}`;
    const [hits, ttlMs, blocked, blockMs] = (await this.redis.eval(LUA, 2, k, `${k}:b`, ttl, limit, blockDuration)) as number[];
    return { totalHits: hits, timeToExpire: Math.ceil(Math.max(ttlMs, 0) / 1000), isBlocked: blocked === 1, timeToBlockExpire: Math.ceil(blockMs / 1000) };
  }
}

/**
 * Đếm theo tài khoản khi đã đăng nhập, theo IP khi chưa. Cả lớp doanh nghiệp dùng chung một đường mạng
 * (một IP công cộng) vẫn xem video, gửi nhịp tiến độ bình thường; mỗi người có hạn mức riêng.
 * Chạy sau SessionGuard nên req.user đã có (phiên đã được kiểm tra, không tin cookie tùy ý).
 */
@Injectable()
export class LmsThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    if (req.user?.id) return `u:${req.user.id}`;
    return `ip:${req.ip}`;
  }
}
