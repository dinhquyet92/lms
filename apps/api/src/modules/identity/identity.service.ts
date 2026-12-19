import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { PrismaService } from '../../common/prisma.service.js';
import { newId, randomToken, sha256 } from '../../common/ids.js';

const SESSION_DAYS = 14;
// Argon2id, tham số theo khuyến nghị OWASP (19 MiB, 2 vòng)
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class IdentityService {
  constructor(private prisma: PrismaService) {}

  hashPassword(pw: string) {
    return hash(pw, ARGON);
  }

  async register(email: string, fullName: string, password: string) {
    email = email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists?.passwordHash) throw new ConflictException('Email này đã có tài khoản');
    const passwordHash = await this.hashPassword(password);
    if (exists) {
      // Tài khoản được tạo sẵn từ file Excel nhưng chưa đặt mật khẩu
      return this.prisma.user.update({ where: { id: exists.id }, data: { passwordHash, fullName, setupTokenHash: null } });
    }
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

  async setupPassword(token: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { setupTokenHash: sha256(token) } });
    if (!user) throw new BadRequestException('Liên kết đặt mật khẩu không hợp lệ hoặc đã dùng');
    return this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await this.hashPassword(password), setupTokenHash: null },
    });
  }

  async setupInfo(token: string) {
    const user = await this.prisma.user.findUnique({ where: { setupTokenHash: sha256(token) } });
    if (!user) throw new BadRequestException('Liên kết đặt mật khẩu không hợp lệ hoặc đã dùng');
    return { email: user.email, fullName: user.fullName };
  }
}
