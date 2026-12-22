import { Body, Controller, Get, GoneException, NotFoundException, Param, Post, Res } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { decodeProtectedHeader, importJWK, jwtVerify, SignJWT } from 'jose';
import { NoCsrf, Public } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { jwks, toolKey } from '../../common/tool-key.js';

class VerifyDto { @IsString() @MaxLength(20000) credential: string }
import { webOrigin } from '../packages/token.js';

/**
 * Open Badges 3.0: mỗi chứng chỉ hoàn thành khóa là một OpenBadgeCredential (Verifiable Credential của W3C),
 * ký dạng VC-JWT (RS256) bằng khóa của hệ thống. Ví điện tử và bên thứ ba kiểm tra chữ ký bằng JWKS công khai.
 * Người học được định danh bằng email đã băm kèm muối (không lộ email), cùng họ tên in trên chứng chỉ.
 */
const OB_CONTEXT = ['https://www.w3.org/ns/credentials/v2', 'https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json'];
const SCHEMA = { id: 'https://purl.imsglobal.org/spec/ob/v3p0/schema/json/ob_v3p0_achievementcredential_schema.json', type: '1EdTechJsonSchemaValidator2019' };
const api = () => `${webOrigin()}/api`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function badgeSvg(title: string, color: string) {
  const words = title.split(/\s+/);
  const lines: string[] = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w).length <= 16) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  const shown = lines.slice(0, 4);
  const top = 185 - (shown.length - 1) * 17;
  const text = shown
    .map((l, i) => `<text x="200" y="${top + i * 34}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="28" font-weight="700" fill="#fff">${esc(l)}</text>`)
    .join('\n');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400" role="img" aria-label="${esc(title)}">`,
    `<circle cx="200" cy="200" r="190" fill="${color}"/>`,
    '<circle cx="200" cy="200" r="168" fill="none" stroke="#fff" stroke-width="6" opacity=".8"/>',
    '<text x="200" y="112" text-anchor="middle" font-family="system-ui,sans-serif" font-size="20" fill="#fff" opacity=".9">HỌC VIỆN LMS</text>',
    text,
    '<text x="200" y="320" text-anchor="middle" font-family="system-ui,sans-serif" font-size="18" fill="#fff" opacity=".9">HOÀN THÀNH KHÓA HỌC</text>',
    '</svg>',
  ].join('\n');
}

@Controller('badges')
export class BadgesController {
  constructor(private prisma: PrismaService) {}

  private issuer() {
    return { id: `${api()}/badges/issuer`, type: ['Profile'], name: 'Học Viện LMS', url: webOrigin(), description: 'Đơn vị cấp chứng chỉ hoàn thành khóa học trực tuyến' };
  }

  private achievement(c: { id: string; slug: string; title: string; summary: string }) {
    return {
      id: `${api()}/badges/achievements/${c.id}`, type: ['Achievement'], achievementType: 'Course', name: c.title,
      description: c.summary || `Hoàn thành khóa học ${c.title}`,
      criteria: { id: `${webOrigin()}/courses/${c.slug}`, narrative: 'Học xong mọi bài của khóa (video phải xem đủ thời lượng giảng viên đặt) và đạt điểm tổng tối thiểu nếu khóa có yêu cầu.' },
      image: { id: `${api()}/badges/achievements/${c.id}/image.svg`, type: 'Image', caption: c.title },
      creator: this.issuer(),
    };
  }

  private async credential(code: string) {
    const cert = await this.prisma.certificate.findUnique({ where: { code } });
    if (!cert) throw new NotFoundException('Không tìm thấy chứng chỉ');
    if (cert.revokedAt) throw new GoneException('Chứng chỉ đã bị thu hồi');
    const [course, user] = await Promise.all([
      this.prisma.course.findUnique({ where: { id: cert.courseId }, select: { id: true, slug: true, title: true, summary: true, instructor: true } }),
      this.prisma.user.findUnique({ where: { id: cert.userId }, select: { email: true, deletedAt: true } }),
    ]);
    if (!course) throw new NotFoundException();
    const snap = cert.snapshot as any;
    // Muối cố định theo chứng chỉ để mã băm không đổi giữa các lần tải
    const salt = createHash('sha256').update(`ob-salt|${cert.id}`).digest('hex').slice(0, 16);
    const identifiers: any[] = [{ type: 'IdentityObject', identityType: 'name', hashed: false, identityHash: snap.learnerName }];
    if (user && !user.deletedAt && !user.email.endsWith('@lti.invalid')) {
      identifiers.push({ type: 'IdentityObject', identityType: 'emailAddress', hashed: true, salt, identityHash: `sha256$${createHash('sha256').update(user.email.toLowerCase() + salt).digest('hex')}` });
    }
    return {
      cert,
      vc: {
        '@context': OB_CONTEXT, id: `${api()}/badges/${cert.code}`, type: ['VerifiableCredential', 'OpenBadgeCredential'],
        name: `Chứng chỉ hoàn thành: ${course.title}`, issuer: this.issuer(), validFrom: cert.issuedAt.toISOString(),
        credentialSubject: { type: ['AchievementSubject'], identifier: identifiers, achievement: this.achievement(course) },
        credentialSchema: [SCHEMA],
        evidence: [{ id: `${webOrigin()}/certificates/${cert.code}`, type: ['Evidence'], name: 'Trang xác minh chứng chỉ', narrative: `Hoàn thành ${snap.hours ?? 0} giờ học với giảng viên ${snap.instructor ?? course.instructor}.` }],
      },
    };
  }

  @Public() @Get('issuer')
  issuerProfile() {
    return { '@context': OB_CONTEXT, ...this.issuer() };
  }

  @Public() @Get('jwks')
  keys() {
    return jwks(this.prisma, 'badge');
  }

  @Public() @Get('achievements/:courseId')
  async achievementJson(@Param('courseId') id: string) {
    const c = await this.prisma.course.findUnique({ where: { id }, select: { id: true, slug: true, title: true, summary: true, status: true } });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException();
    return { '@context': OB_CONTEXT, ...this.achievement(c) };
  }

  /** Ảnh huy hiệu (SVG) tạo từ tên khóa. */
  @Public() @Get('achievements/:courseId/image.svg')
  async image(@Param('courseId') id: string, @Res() res: Response) {
    const c = await this.prisma.course.findUnique({ where: { id }, select: { title: true, coverColor: true } });
    if (!c) throw new NotFoundException();
    const color = /^#[0-9a-f]{6}$/i.test(c.coverColor ?? '') ? c.coverColor! : '#0056d2';
    res.type('image/svg+xml').setHeader('Cache-Control', 'public, max-age=86400');
    res.send(badgeSvg(c.title, color));
  }

  /** Chứng nhận dạng JSON (chưa ký), để xem và để ví đọc thông tin. */
  @Public() @Get(':code')
  async json(@Param('code') code: string, @Res() res: Response) {
    const { vc } = await this.credential(code);
    res.type('application/vc+ld+json; charset=utf-8').send(JSON.stringify(vc, null, 2));
  }

  /** Chứng nhận đã ký (VC-JWT), tải về để đưa vào ví hoặc gửi nhà tuyển dụng. */
  @Public() @Get(':code/jwt')
  async signed(@Param('code') code: string, @Res() res: Response) {
    res.type('application/vc+jwt').setHeader('Content-Disposition', `attachment; filename="huy-hieu-${code}.jwt"`).send(await this.sign(code));
  }

  async sign(code: string) {
    const { vc, cert } = await this.credential(code);
    const k = await toolKey(this.prisma, 'badge');
    return new SignJWT({ vc, jti: vc.id, nonce: randomBytes(8).toString('hex') })
      .setProtectedHeader({ alg: 'RS256', kid: k.kid, typ: 'JWT' })
      .setIssuer(vc.issuer.id)
      .setNotBefore(Math.floor(cert.issuedAt.getTime() / 1000))
      .setIssuedAt()
      .setSubject(`${webOrigin()}/certificates/${cert.code}`)
      .sign(k.privateKey);
  }

  /** Tình trạng một huy hiệu theo mã: còn hiệu lực hay đã thu hồi. Không tự ký rồi tự kiểm. */
  @Public() @Get(':code/verify')
  async status(@Param('code') code: string) {
    const cert = await this.prisma.certificate.findUnique({ where: { code } });
    if (!cert) throw new NotFoundException('Không tìm thấy chứng chỉ');
    const snap = cert.snapshot as any;
    return {
      valid: !cert.revokedAt, revoked: !!cert.revokedAt, revokedAt: cert.revokedAt, issuer: this.issuer().name,
      achievement: snap.courseTitle, validFrom: cert.issuedAt.toISOString(), jwks: `${api()}/badges/jwks`,
    };
  }

  /**
   * Kiểm tra một huy hiệu đã ký (tệp .jwt người học gửi): chữ ký đúng khóa công bố của hệ thống, đúng người cấp,
   * và chứng chỉ gốc chưa bị thu hồi.
   */
  @Public() @NoCsrf() @Post('verify')
  async verifyCredential(@Body() dto: VerifyDto) {
    const jwt = dto.credential.trim();
    let payload: any;
    try {
      const { kid } = decodeProtectedHeader(jwt);
      const key = (await jwks(this.prisma, 'badge')).keys.find((x: any) => x.kid === kid);
      if (!key) return { valid: false, reason: 'Khóa ký không phải của hệ thống này' };
      ({ payload } = await jwtVerify(jwt, await importJWK(key, 'RS256'), { issuer: `${api()}/badges/issuer` }));
    } catch {
      return { valid: false, reason: 'Chữ ký không hợp lệ hoặc tệp không phải huy hiệu của hệ thống' };
    }
    const code = String(payload?.sub ?? '').split('/').pop() ?? '';
    const cert = code ? await this.prisma.certificate.findUnique({ where: { code } }) : null;
    if (!cert) return { valid: false, reason: 'Không còn chứng chỉ gốc' };
    if (cert.revokedAt) return { valid: false, revoked: true, reason: 'Chứng chỉ đã bị thu hồi' };
    const vc = payload.vc;
    return { valid: true, code, issuer: vc?.issuer?.name, achievement: vc?.credentialSubject?.achievement?.name, validFrom: vc?.validFrom };
  }
}
