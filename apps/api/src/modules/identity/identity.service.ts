import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import QRCode from 'qrcode';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { OutboxService } from '../../common/outbox.service.js';
import { RedisService } from '../../common/redis.service.js';
import { AuditService } from '../../common/audit.service.js';
import { isStaffRole, STAFF_SESSION_HOURS, type AuthUser } from '../../common/auth.js';
import { staffMfaMode } from '../../common/config.js';
import { openMediaKey, sealMediaKey } from '../../common/media-crypto.js';
import { newTotpSecret, otpauthUrl, verifyTotp, base32Encode } from '../../common/totp.js';
import { newId, randomToken, sha256 } from '../../common/ids.js';
import { passwordProblem } from '../../common/password.js';
import type { SsoSessionInfo } from './sso.service.js';


const SESSION_DAYS = 14;
/** Liên kết đặt mật khẩu (tài khoản do đơn vị tạo sẵn) hết hạn sau 7 ngày. */
export const SETUP_TOKEN_TTL_MS = 7 * 86400_000;
/** Không gửi lại liên kết đặt mật khẩu quá một lần trong 10 phút cho cùng một tài khoản. */
const SETUP_RESEND_GAP_MS = 10 * 60_000;
/** Liên kết đặt lại mật khẩu (quên mật khẩu) hết hạn sau 1 giờ. */
const RESET_TOKEN_TTL_MS = 60 * 60_000;
/** Vé đăng nhập chờ nhập mã TOTP: 5 phút, tối đa 5 lần nhập sai. */
const MFA_TICKET_TTL_S = 300;
const MFA_TICKET_TRIES = 5;
const ISSUER = () => process.env.TOTP_ISSUER ?? 'Học Viện LMS';
const web = () => process.env.WEB_ORIGIN ?? 'http://localhost:3000';
// Argon2id, tham số theo khuyến nghị OWASP (19 MiB, 2 vòng)
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
/** Chống dò mật khẩu: đếm lần sai trong Valkey (dùng chung mọi tiến trình), theo email và theo IP, trong 15 phút. */
const LOGIN_WINDOW_S = 15 * 60;
const LOGIN_FAILS_PER_ACCOUNT = Number(process.env.LOGIN_FAILS_PER_ACCOUNT ?? 10);
const LOGIN_FAILS_PER_IP = Number(process.env.LOGIN_FAILS_PER_IP ?? 100);
/** Một câu trả lời cho mọi lần đăng nhập không thành: không lộ email có tài khoản hay đã xác minh hay chưa. */
export const LOGIN_FAILED = 'Email hoặc mật khẩu không đúng. Nếu vừa đăng ký, hãy mở liên kết xác minh trong email trước khi đăng nhập.';

@Injectable()
export class IdentityService {
  constructor(private prisma: PrismaService, private outbox: OutboxService, private redis: RedisService, private audit: AuditService) {}

  hashPassword(pw: string) {
    return hash(pw, ARGON);
  }

  /**
   * Đăng ký: luôn trả lời giống nhau dù email đã có tài khoản hay chưa (không lộ email nào đã đăng ký),
   * không đăng nhập ngay. Người đăng ký mở liên kết xác minh trong email để vào học.
   * Email đã có tài khoản: chủ hộp thư nhận thư báo (hoặc liên kết đặt mật khẩu nếu đơn vị tạo sẵn tài khoản).
   */
  async register(email: string, fullName: string, password: string) {
    email = email.trim().toLowerCase();
    const problem = passwordProblem(password, { email, fullName });
    if (problem) throw new BadRequestException(problem);
    // Băm mật khẩu cả khi email đã có tài khoản, để thời gian trả lời không khác nhau
    const passwordHash = await this.hashPassword(password);
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) {
      // Tài khoản do đơn vị tạo sẵn (nhập từ Excel) chưa đặt mật khẩu: không cho đặt ở đây (ai biết email cũng làm được),
      // chỉ gửi lại liên kết đặt mật khẩu vào hộp thư.
      if (!exists.deletedAt && !exists.passwordHash) await this.resendSetupLink(exists);
      else if (!exists.deletedAt) await this.noticeExistingAccount(exists);
      return { ok: true, checkEmail: true };
    }
    const token = randomToken();
    const u = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { id: newId(), email, fullName, passwordHash, emailVerifyTokenHash: sha256(token) } });
      await this.queueVerifyEmail(tx, u, token);
      return u;
    });
    // Gửi lại (tạo liên kết mới, liên kết cũ hết dùng) tối đa mỗi 10 phút: đăng nhập thử ngay sau khi đăng ký không làm hỏng liên kết vừa gửi
    await this.redis.set(`lms:verify-sent:${u.id}`, '1', 'EX', 600, 'NX');
    return { ok: true, checkEmail: true };
  }

  /** Có người đăng ký bằng email đã có tài khoản: báo chủ hộp thư (tối đa mỗi 10 phút). */
  private async noticeExistingAccount(u: { id: string; email: string; fullName: string }) {
    if (!(await this.redis.set(`lms:reg-notice:${u.id}`, '1', 'EX', 600, 'NX'))) return;
    await this.prisma.$transaction((tx) => this.outbox.add(tx, {
      type: 'EmailRequested',
      payload: {
        to: u.email, subject: 'Có người đăng ký bằng email của bạn',
        body: `Xin chào ${u.fullName},\n\nVừa có yêu cầu tạo tài khoản mới bằng email này, nhưng email đã có tài khoản. Nếu là bạn, hãy đăng nhập tại ${web()}/login hoặc dùng Quên mật khẩu tại ${web()}/forgot.\n\nNếu không phải bạn, hãy bỏ qua email này; tài khoản của bạn không thay đổi.`,
      },
    }));
  }

  private queueVerifyEmail(tx: Tx, u: { email: string; fullName: string }, token: string) {
    return this.outbox.add(tx, {
      type: 'EmailRequested',
      payload: {
        to: u.email,
        subject: 'Xác minh email tài khoản học',
        body: `Xin chào ${u.fullName},\n\nMở liên kết sau để xác minh email của bạn: ${web()}/verify-email/${token}\n\nTài khoản chưa xác minh có thể bị lấy lại nếu chủ thật của email này được đơn vị cấp quyền học. Nếu bạn không tạo tài khoản, hãy bỏ qua email này.`,
      },
    });
  }

  /** Gửi lại email xác minh (tối đa mỗi 10 phút). */
  async resendVerification(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (u.emailVerifiedAt) return { ok: true, verified: true };
    if (!(await this.redis.set(`lms:verify-sent:${u.id}`, '1', 'EX', 600, 'NX'))) return { ok: true };
    const token = randomToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { emailVerifyTokenHash: sha256(token) } });
      await this.queueVerifyEmail(tx, u, token);
    });
    return { ok: true };
  }

  /** Mở liên kết xác minh: đánh dấu đã xác minh và trả tài khoản để đăng nhập luôn (chủ hộp thư mới có liên kết). */
  async verifyEmail(token: string) {
    const u = await this.prisma.user.findUnique({ where: { emailVerifyTokenHash: sha256(token) } });
    if (!u || u.deletedAt) throw new BadRequestException('Liên kết xác minh không hợp lệ hoặc đã dùng');
    return this.prisma.user.update({ where: { id: u.id }, data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null } });
  }

  async login(email: string, password: string, ip = '') {
    email = email.trim().toLowerCase();
    const ek = `lms:lf:e:${sha256(email)}`;
    const ik = `lms:lf:ip:${ip}`;
    const [ef, ifl] = await this.redis.mget(ek, ik);
    // Khóa cả với email không có tài khoản, để việc bị khóa không lộ email nào tồn tại
    if (Number(ef) >= LOGIN_FAILS_PER_ACCOUNT || Number(ifl) >= LOGIN_FAILS_PER_IP) {
      throw new HttpException('Đăng nhập sai quá nhiều lần. Thử lại sau 15 phút hoặc dùng Quên mật khẩu.', 429);
    }
    const user = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
    // So sánh cả khi không có user để thời gian phản hồi không lộ email tồn tại hay không
    const ok = user?.passwordHash ? await verify(user.passwordHash, password) : (await this.hashPassword(password), false);
    if (!user || !ok) {
      await this.redis.multi().incr(ek).expire(ek, LOGIN_WINDOW_S).incr(ik).expire(ik, LOGIN_WINDOW_S).exec();
      if (user) await this.audit.log(null, 'auth.login_failed', 'User', user.id, { ip });
      throw new UnauthorizedException(LOGIN_FAILED);
    }
    if (!user.emailVerifiedAt) {
      // Đúng mật khẩu nhưng chưa xác minh email: gửi lại thư xác minh, trả lời như mọi lần không thành
      await this.resendVerification(user.id).catch(() => {});
      throw new UnauthorizedException(LOGIN_FAILED);
    }
    await this.redis.del(ek);
    await this.audit.log({ id: user.id, email: user.email, fullName: user.fullName, role: user.role, orgId: user.orgId }, 'auth.login', 'User', user.id, { ip });
    return user;
  }

  /** Giới hạn số thiết bị đăng nhập cùng lúc để hạn chế chia sẻ tài khoản; phiên cũ nhất bị đăng xuất. */
  static MAX_SESSIONS = Number(process.env.MAX_SESSIONS ?? 3);

  async createSession(userId: string, userAgent?: string, opts: { staff?: boolean; mfa?: boolean; sso?: SsoSessionInfo | null } = {}) {
    const old = await this.prisma.session.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: { id: true } });
    const drop = old.slice(IdentityService.MAX_SESSIONS - 1).map((s) => s.id);
    if (drop.length) await this.prisma.session.deleteMany({ where: { id: { in: drop } } });
    const token = randomToken();
    const maxAgeMs = opts.staff ? STAFF_SESSION_HOURS * 3600_000 : SESSION_DAYS * 86400_000;
    await this.prisma.session.create({
      data: {
        id: newId(), userId, tokenHash: sha256(token), userAgent: userAgent?.slice(0, 200),
        expiresAt: new Date(Date.now() + maxAgeMs), mfaAt: opts.mfa ? new Date() : null,
        ssoSid: opts.sso?.sid ?? null, ssoSub: opts.sso?.sub ?? null, ssoIdToken: opts.sso?.idToken ?? null,
      },
    });
    return { token, maxAgeMs };
  }

  /** Xóa phiên; trả thông tin SSO của phiên (nếu mở bằng SSO) để đăng xuất chung bên IdP. */
  async destroySession(token: string) {
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) }, select: { ssoSub: true, ssoIdToken: true } });
    await this.prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
    return s;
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

  /** Đặt mật khẩu qua liên kết gửi vào email (tài khoản tạo sẵn hoặc quên mật khẩu): chứng minh sở hữu email, đăng xuất mọi thiết bị cũ. */
  async setupPassword(token: string, password: string) {
    const user = await this.userBySetupToken(token);
    const problem = passwordProblem(password, user);
    if (problem) throw new BadRequestException(problem);
    const passwordHash = await this.hashPassword(password);
    return this.prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { userId: user.id } });
      return tx.user.update({
        where: { id: user.id },
        data: { passwordHash, setupTokenHash: null, setupTokenExpiresAt: null, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), emailVerifyTokenHash: null },
      });
    });
  }

  /**
   * Quên mật khẩu: luôn trả lời giống nhau dù email có tài khoản hay không. Có tài khoản thì gửi liên kết đặt lại (1 giờ),
   * tối đa mỗi 10 phút một lần cho cùng tài khoản.
   */
  async forgotPassword(email: string) {
    const u = await this.prisma.user.findFirst({ where: { email: email.trim().toLowerCase(), deletedAt: null } });
    if (!u || u.email.endsWith('.invalid')) return { ok: true };
    if (!(await this.redis.set(`lms:pwreset:${u.id}`, '1', 'EX', 600, 'NX'))) return { ok: true };
    const token = randomToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { setupTokenHash: sha256(token), setupTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) } });
      await this.outbox.add(tx, {
        type: 'EmailRequested',
        payload: {
          to: u.email,
          subject: 'Đặt lại mật khẩu',
          body: `Xin chào ${u.fullName},\n\nCó yêu cầu đặt lại mật khẩu cho tài khoản này. Mở liên kết sau trong 1 giờ để đặt mật khẩu mới: ${web()}/setup/${token}\n\nĐặt mật khẩu mới sẽ đăng xuất tài khoản trên mọi thiết bị. Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu cũ vẫn dùng được.`,
        },
      });
    });
    return { ok: true };
  }

  /** Đổi mật khẩu khi đang đăng nhập: cần mật khẩu hiện tại; các thiết bị khác bị đăng xuất. */
  async changePassword(user: AuthUser, sessionId: string, current: string, next: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!u.passwordHash || !(await verify(u.passwordHash, current))) throw new BadRequestException('Mật khẩu hiện tại không đúng');
    if (current === next) throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
    const problem = passwordProblem(next, u);
    if (problem) throw new BadRequestException(problem);
    const passwordHash = await this.hashPassword(next);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: u.id }, data: { passwordHash } }),
      this.prisma.session.deleteMany({ where: { userId: u.id, id: { not: sessionId } } }),
    ]);
    await this.audit.log(user, 'auth.password_change', 'User', u.id);
    return { ok: true };
  }

  // ─── Xác thực hai lớp (TOTP) ───

  /** Bước 2 của đăng nhập cho tài khoản đã bật TOTP: cấp vé ngắn hạn, chưa tạo phiên. */
  async issueMfaTicket(userId: string, sso?: SsoSessionInfo) {
    const ticket = randomToken();
    await this.redis.set(`lms:mfa:${sha256(ticket)}`, userId, 'EX', MFA_TICKET_TTL_S);
    // Đăng nhập qua SSO: giữ thông tin phiên IdP để gắn vào phiên LMS khi nhập đúng mã
    if (sso) await this.redis.set(`lms:mfa:${sha256(ticket)}:sso`, JSON.stringify(sso), 'EX', MFA_TICKET_TTL_S);
    return ticket;
  }

  /** Thông tin SSO đi kèm vé bước 2 (nếu vé cấp từ đăng nhập SSO). Đọc một lần. */
  async takeMfaTicketSso(ticket: string): Promise<SsoSessionInfo | null> {
    const raw = await this.redis.getdel(`lms:mfa:${sha256(String(ticket))}:sso`);
    return raw ? JSON.parse(raw) : null;
  }

  async completeMfaLogin(ticket: string, code: string) {
    const key = `lms:mfa:${sha256(String(ticket))}`;
    const userId = await this.redis.get(key);
    if (!userId) throw new UnauthorizedException('Phiên đăng nhập đã hết hạn, hãy nhập lại email và mật khẩu');
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u || u.deletedAt || !u.totpSecret) { await this.redis.del(key); throw new UnauthorizedException('Phiên đăng nhập đã hết hạn, hãy nhập lại email và mật khẩu'); }
    if (!(await this.checkTotp(u, code))) {
      const n = await this.redis.incr(`${key}:n`);
      await this.redis.expire(`${key}:n`, MFA_TICKET_TTL_S);
      if (n >= MFA_TICKET_TRIES) { await this.redis.del(key, `${key}:n`); throw new UnauthorizedException('Nhập sai mã quá nhiều lần, hãy đăng nhập lại'); }
      throw new UnauthorizedException('Mã xác thực không đúng');
    }
    await this.redis.del(key, `${key}:n`);
    return u;
  }

  /** Kiểm tra mã của người đã bật TOTP và ghi lại bước đã dùng (không cho dùng lại cùng mã). */
  private async checkTotp(u: { id: string; totpSecret: Uint8Array | null; totpLastStep: number | null }, code: string) {
    if (!u.totpSecret) return false;
    const step = verifyTotp(openMediaKey(u.totpSecret), code, u.totpLastStep);
    if (step === null) return false;
    // cập nhật có điều kiện để hai yêu cầu cùng mã gửi song song chỉ một cái qua
    const r = await this.prisma.user.updateMany({ where: { id: u.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
    return r.count === 1;
  }

  async mfaStatus(user: AuthUser | undefined, sessionMfaAt: Date | null | undefined) {
    if (!user) return null;
    const u = await this.prisma.user.findUnique({ where: { id: user.id }, select: { totpEnabledAt: true, emailVerifiedAt: true, passwordHash: true, _count: { select: { externalIdentities: true } } } });
    return {
      enabled: !!u?.totpEnabledAt,
      verified: !!sessionMfaAt,
      required: isStaffRole(user.role) && staffMfaMode() === 'required',
      emailVerified: !!u?.emailVerifiedAt,
      /** Có mật khẩu riêng trên LMS (tài khoản tạo qua SSO thì chưa có) */
      hasPassword: !!u?.passwordHash,
      /** Đã gắn tài khoản đăng nhập một lần (WSO2) */
      ssoLinked: (u?._count.externalIdentities ?? 0) > 0,
    };
  }

  /** Tạo khóa bí mật mới (chưa bật) để người dùng quét vào ứng dụng xác thực; giữ 10 phút. */
  async totpSetup(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (u.totpEnabledAt) throw new ConflictException('Tài khoản đã bật xác thực hai lớp. Nhờ quản trị đặt lại nếu đổi điện thoại.');
    const secret = newTotpSecret();
    await this.redis.set(`lms:totp-pending:${u.id}`, sealMediaKey(secret).toString('base64'), 'EX', 600);
    const url = otpauthUrl(secret, u.email, ISSUER());
    return { secret: base32Encode(secret), otpauthUrl: url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
  }

  /** Bật TOTP sau khi người dùng nhập đúng mã đầu tiên; phiên hiện tại tính là đã xác thực, các thiết bị khác bị đăng xuất. */
  async totpEnable(user: AuthUser, sessionId: string, code: string) {
    const pending = await this.redis.get(`lms:totp-pending:${user.id}`);
    if (!pending) throw new BadRequestException('Mã QR đã hết hạn, hãy tạo lại');
    const sealed = Buffer.from(pending, 'base64');
    const step = verifyTotp(openMediaKey(sealed), code, null);
    if (step === null) throw new BadRequestException('Mã xác thực không đúng. Kiểm tra giờ trên điện thoại rồi thử mã mới.');
    const r = await this.prisma.user.updateMany({ where: { id: user.id, totpEnabledAt: null }, data: { totpSecret: new Uint8Array(sealed), totpEnabledAt: new Date(), totpLastStep: step } });
    if (!r.count) throw new ConflictException('Tài khoản đã bật xác thực hai lớp');
    await this.redis.del(`lms:totp-pending:${user.id}`);
    await this.prisma.session.update({ where: { id: sessionId }, data: { mfaAt: new Date() } });
    await this.prisma.session.deleteMany({ where: { userId: user.id, id: { not: sessionId } } });
    await this.audit.log(user, 'auth.totp_enable', 'User', user.id);
    return { ok: true };
  }

  /** Xác thực phiên đang mở (ví dụ đăng nhập từ trước khi bật TOTP) bằng mã TOTP. */
  async totpVerifySession(user: AuthUser, sessionId: string, code: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!u.totpEnabledAt) throw new BadRequestException('Tài khoản chưa bật xác thực hai lớp');
    if (!(await this.checkTotp(u, code))) throw new BadRequestException('Mã xác thực không đúng');
    await this.prisma.session.update({ where: { id: sessionId }, data: { mfaAt: new Date() } });
    return { ok: true };
  }

  /** Quản trị đặt lại TOTP cho người mất điện thoại: xóa khóa, đăng xuất mọi thiết bị; họ phải bật lại khi đăng nhập. */
  async adminResetTotp(actor: AuthUser, userId: string) {
    if (userId === actor.id) throw new ForbiddenException('Không tự đặt lại xác thực hai lớp của chính mình; nhờ một quản trị khác');
    await this.prisma.user.update({ where: { id: userId }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null } });
    await this.prisma.session.deleteMany({ where: { userId } });
    await this.audit.log(actor, 'auth.totp_reset', 'User', userId);
    return { ok: true };
  }

  async setupInfo(token: string) {
    const user = await this.userBySetupToken(token);
    return { email: user.email, fullName: user.fullName };
  }
}
