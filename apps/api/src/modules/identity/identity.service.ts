import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { PrismaService } from '../../common/prisma.service.js';
import { OutboxService } from '../../common/outbox.service.js';
import { newId, randomToken, sha256 } from '../../common/ids.js';

const SESSION_DAYS = 14;
/** Liên kết đặt mật khẩu (tài khoản do đơn vị tạo sẵn) hết hạn sau 7 ngày. */
export const SETUP_TOKEN_TTL_MS = 7 * 86400_000;
/** Không gửi lại liên kết đặt mật khẩu quá một lần trong 10 phút cho cùng một tài khoản. */
const SETUP_RESEND_GAP_MS = 10 * 60_000;
const web = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';
// Argon2id, tham số theo khuyến nghị OWASP (19 MiB, 2 vòng)
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class IdentityService {
  constructor(private prisma: PrismaService, private outbox: OutboxService) {}

  hashPassword(pw: string) {
    return hash(pw, ARGON);
  }

  async register(email: string, fullName: string, password: string) {
    email = email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists && (exists.passwordHash || exists.deletedAt)) throw new ConflictException('Email này đã có tài khoản');
    if (exists) {
      // Tài khoản do đơn vị tạo sẵn (nhập từ Excel) nhưng chưa đặt mật khẩu. Không cho đặt mật khẩu ở đây,
      // vì ai biết email cũng làm được và chiếm luôn suất học. Chỉ chủ hộp thư mới đặt được, qua liên kết gửi vào email.
      await this.resendSetupLink(exists);
      throw new ConflictException('Email này đã được đơn vị của bạn tạo tài khoản. Hãy mở liên kết đặt mật khẩu trong email để bắt đầu học.');
    }
    const passwordHash = await this.hashPassword(password);
    return this.prisma.user.create({ data: { id: newId(), email, fullName, passwordHash } });
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findFirst({ where: { email: email.trim().toLowerCase(), deletedAt: null } });
    // So sánh cả khi không có user để thời gian phản hồi không lộ email tồn tại hay không
    const ok = user?.passwordHash ? await verify(user.passwordHash, password) : (await this.hashPassword(password), false);
    if (!user || !ok) throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    return user;
  }

  /** Giới hạn số thiết bị đăng nhập cùng lúc để hạn chế chia sẻ tài khoản; phiên cũ nhất bị đăng xuất. */
  static MAX_SESSIONS = Number(process.env.MAX_SESSIONS ?? 3);

  async createSession(userId: string, userAgent?: string) {
    const old = await this.prisma.session.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: { id: true } });
    const drop = old.slice(IdentityService.MAX_SESSIONS - 1).map((s) => s.id);
    if (drop.length) await this.prisma.session.deleteMany({ where: { id: { in: drop } } });
    const token = randomToken();
    await this.prisma.session.create({
      data: {
        id: newId(), userId, tokenHash: sha256(token), userAgent: userAgent?.slice(0, 200),
        expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000),
      },
    });
    return { token, maxAgeMs: SESSION_DAYS * 86400_000 };
  }

  async destroySession(token: string) {
    await this.prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
  }

  /** Gửi lại liên kết đặt mật khẩu cho tài khoản tạo sẵn, tối đa một lần mỗi 10 phút. */
  private async resendSetupLink(user: { id: string; email: string; fullName: string; setupTokenExpiresAt: Date | null }) {
    const lastSentAt = user.setupTokenExpiresAt ? user.setupTokenExpiresAt.getTime() - SETUP_TOKEN_TTL_MS : 0;
    if (Date.now() - lastSentAt < SETUP_RESEND_GAP_MS) return;
    const token = randomToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { setupTokenHash: sha256(token), setupTokenExpiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS) } });
      await this.outbox.add(tx, {
        type: 'EmailRequested',
        payload: {
          to: user.email,
          subject: 'Đặt mật khẩu tài khoản học',
          body: `Xin chào ${user.fullName},\n\nĐơn vị của bạn đã tạo sẵn tài khoản học cho email này. Đặt mật khẩu để bắt đầu (liên kết dùng được trong 7 ngày): ${web()}/setup/${token}\n\nNếu bạn không yêu cầu, hãy bỏ qua email này.`,
        },
      });
    });
  }

  private async userBySetupToken(token: string) {
    const user = await this.prisma.user.findUnique({ where: { setupTokenHash: sha256(token) } });
    if (!user || user.deletedAt || (user.setupTokenExpiresAt && user.setupTokenExpiresAt < new Date())) {
      throw new BadRequestException('Liên kết đặt mật khẩu không hợp lệ, đã dùng hoặc đã hết hạn');
    }
    return user;
  }

  async setupPassword(token: string, password: string) {
    const user = await this.userBySetupToken(token);
    return this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await this.hashPassword(password), setupTokenHash: null, setupTokenExpiresAt: null },
    });
  }

  async setupInfo(token: string) {
    const user = await this.userBySetupToken(token);
    return { email: user.email, fullName: user.fullName };
  }
}
