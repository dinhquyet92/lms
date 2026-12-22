import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor() {
    super(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: 3, lazyConnect: false });
  }
  async onModuleDestroy() {
    this.disconnect();
  }
}

/** Khóa Valkey cho nhịp tiến độ: lms:hb:users (tập người có dữ liệu), lms:hb:<userId> (hash lessonId → giây) */
export const HB_USERS = 'lms:hb:users';
export const hbKey = (userId: string) => `lms:hb:${userId}`;

/** Worker ghi thời điểm còn chạy mỗi 30 giây, hết hạn sau 3 phút. */
export const WORKER_BEAT_KEY = 'lms:worker:beat';
