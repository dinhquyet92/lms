import { mediaSigningSecret } from '../../common/config.js';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Khóa ký URL media. Demo: lấy từ biến môi trường; thật: nằm trong kho bí mật.
const secret = () => mediaSigningSecret();

/** URL có chữ ký, hết hạn sau vài phút, gắn với người dùng và đúng một bài của một khóa. */
export function signMedia(courseId: string, lessonId: string, userId: string, ttlSec = 600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = createHmac('sha256', secret()).update(`${courseId}.${lessonId}.${userId}.${exp}`).digest('base64url');
  return `${userId}.${exp}.${sig}`;
}

export function verifyMedia(courseId: string, lessonId: string, token: string): { userId: string } | null {
  const [userId, expS, sig] = token.split('.');
  if (!userId || !expS || !sig) return null;
  if (Number(expS) < Date.now() / 1000) return null;
  const want = createHmac('sha256', secret()).update(`${courseId}.${lessonId}.${userId}.${expS}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { userId };
}
