import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { readFile } from 'node:fs/promises';
import { LANG_RE, normalizeToVtt } from '../content/captions.js';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname } from 'node:path';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { OutboxService } from '../../common/outbox.service.js';
import { newId } from '../../common/ids.js';
import { storage } from '../../adapters/storage.js';
import { cleanMediaError, probe } from './transcode.js';

const ALLOWED = ['.mp4', '.mov', '.mkv', '.webm', '.m4v'];
const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm' };
/** Một lần PUT lên kho S3 tối đa 5 GB. */
export const DIRECT_MAX_BYTES = 5 * 1024 * 1024 * 1024;
/**
 * Tải thẳng lên kho S3. MEDIA_DIRECT_UPLOAD=on: luôn bật; off: luôn gửi qua API. Trống: bật khi trình duyệt
 * đi tới được kho (có S3_PUBLIC_ENDPOINT, hoặc S3_ENDPOINT là https://, hoặc trống là AWS S3). SeaweedFS trong
 * docker compose ở http://seaweedfs:8333 chỉ trong mạng Docker, nên chưa có tên miền kho thì gửi qua API.
 */
export const directUpload = () => {
  if (!storage().signedPutUrl) return false;
  const v = process.env.MEDIA_DIRECT_UPLOAD;
  if (v === 'off') return false;
  if (v === 'on') return true;
  const endpoint = process.env.S3_ENDPOINT ?? '';
  return !!process.env.S3_PUBLIC_ENDPOINT || endpoint === '' || endpoint.startsWith('https://');
};

class DirectUploadDto {
  @IsString() @MinLength(1) @MaxLength(200) filename: string;
  @IsInt() @Min(1) @Max(DIRECT_MAX_BYTES) sizeBytes: number;
}

class CaptionDto {
  @Matches(LANG_RE, { message: 'Mã ngôn ngữ dạng vi, en hoặc en-US' }) lang: string;
  @IsString() @MinLength(1) @MaxLength(60) label: string;
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() isDefault?: boolean;
}

@Controller('admin/media')
export class MediaController {
  constructor(private prisma: PrismaService, private outbox: OutboxService) {}

  /**
   * Tải video gốc lên. File ghi tạm ra đĩa (không giữ trong RAM), kiểm tra bằng ffprobe,
   * rồi chuyển vào kho file. Worker chuyển mã HLS ở nền, giao diện hỏi trạng thái.
   */
  @Roles('INSTRUCTOR') @Post()
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: 4 * 1024 * 1024 * 1024 } }))
  async upload(@UploadedFile() file: { path: string; originalname: string; size: number } | undefined, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn file');
    try {
      if (!ALLOWED.includes(extname(file.originalname).toLowerCase())) throw new BadRequestException('Chỉ nhận video MP4, MOV, MKV, WebM');
      try { await probe(file.path); } catch (e: any) { throw new BadRequestException(cleanMediaError(e)); }
      const id = newId();
      const originalKey = `originals/${id}${extname(file.originalname).toLowerCase()}`;
      await storage().put(originalKey, createReadStream(file.path));
      const asset = await this.prisma.$transaction(async (tx) => {
        const a = await tx.mediaAsset.create({
          data: { id, orgId: u.orgId ?? id, filename: file.originalname.slice(0, 200), sizeBytes: BigInt(file.size), originalKey, status: 'UPLOADED', createdById: u.id },
        });
        await this.outbox.add(tx, { type: 'MediaUploaded', payload: { assetId: id } });
        return a;
      });
      return this.view(asset);
    } finally {
      await rm(file.path, { force: true });
    }
  }

  /** Giao diện hỏi cách tải: thẳng lên kho (S3) hay gửi qua máy chủ API (kho trên đĩa). */
  @Roles('INSTRUCTOR') @Get('upload-mode')
  uploadMode() {
    return directUpload() ? { direct: true, maxBytes: DIRECT_MAX_BYTES } : { direct: false, maxBytes: 4 * 1024 * 1024 * 1024 };
  }

  /**
   * Bước 1 của tải thẳng: tạo bản ghi chờ tải và trả URL có chữ ký (hạn 2 giờ) để trình duyệt PUT file lên kho.
   * Video không đi qua máy chủ API, nên tải file vài GB không chiếm băng thông và đĩa tạm của API.
   */
  @Roles('INSTRUCTOR') @Post('uploads')
  async startDirect(@Body() dto: DirectUploadDto, @CurrentUser() u: AuthUser) {
    if (!directUpload()) throw new ConflictException('Kho file hiện tại không hỗ trợ tải thẳng, hãy gửi file qua POST /admin/media');
    const ext = extname(dto.filename).toLowerCase();
    if (!ALLOWED.includes(ext)) throw new BadRequestException('Chỉ nhận video MP4, MOV, MKV, WebM');
    const id = newId();
    const originalKey = `originals/${id}${ext}`;
    const expiresSec = 2 * 3600;
    const url = await storage().signedPutUrl!(originalKey, MIME[ext], expiresSec);
    await this.prisma.mediaAsset.create({
      data: { id, orgId: u.orgId ?? id, filename: dto.filename.slice(0, 200), sizeBytes: BigInt(dto.sizeBytes), originalKey, status: 'PENDING_UPLOAD', createdById: u.id },
    });
    return { id, url, method: 'PUT', headers: { 'Content-Type': MIME[ext] }, expiresAt: new Date(Date.now() + expiresSec * 1000) };
  }

  /** Bước 2: trình duyệt báo đã tải xong. Kiểm tra file có trên kho, đúng cỡ đã khai, rồi giao cho worker kiểm tra và chuyển mã. */
  @Roles('INSTRUCTOR') @Post(':id/complete')
  async completeDirect(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const a = await this.prisma.mediaAsset.findFirst({ where: { id, ...this.mine(u) } });
    if (!a) throw new NotFoundException('Không tìm thấy video');
    if (a.status !== 'PENDING_UPLOAD') return this.get(id, u);
    const size = await storage().size(a.originalKey);
    if (size === null) throw new BadRequestException('Chưa thấy file trên kho. Tải lên chưa xong hoặc đã lỗi, hãy thử lại.');
    if (size !== Number(a.sizeBytes) || size > DIRECT_MAX_BYTES) {
      await storage().remove(a.originalKey).catch(() => {});
      await this.prisma.mediaAsset.delete({ where: { id } });
      throw new BadRequestException('File trên kho không đúng cỡ đã khai, đã xóa. Hãy tải lại.');
    }
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.mediaAsset.updateMany({ where: { id, status: 'PENDING_UPLOAD' }, data: { status: 'UPLOADED' } });
      if (r.count) await this.outbox.add(tx, { type: 'MediaUploaded', payload: { assetId: id } });
    });
    return this.get(id, u);
  }

  private view(a: any) {
    return {
      id: a.id, filename: a.filename, sizeBytes: a.sizeBytes, status: a.status, durationSec: a.durationSec, renditions: a.renditions, error: a.error, createdAt: a.createdAt,
      captions: (a.captions ?? []).map((c: any) => ({ id: c.id, lang: c.lang, label: c.label, cueCount: c.cueCount, isDefault: c.isDefault })),
    };
  }

  /**
   * Thêm hoặc thay phụ đề (WebVTT hoặc SRT, đổi sang WebVTT). Mỗi ngôn ngữ một file; tải lại cùng ngôn ngữ thì thay file cũ.
   * Có hiệu lực ngay cho mọi bài gắn video này, không cần xuất bản lại.
   */
  @Roles('INSTRUCTOR') @Post(':id/captions')
  @UseInterceptors(FileInterceptor('file', { dest: tmpdir(), limits: { fileSize: 2 * 1024 * 1024 } }))
  async addCaption(@Param('id') id: string, @UploadedFile() file: { path: string; originalname: string } | undefined, @Body() dto: CaptionDto, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn file phụ đề');
    try {
      const a = await this.prisma.mediaAsset.findFirst({ where: { id, ...this.mine(u) } });
      if (!a) throw new NotFoundException('Không tìm thấy video');
      if (!['.vtt', '.srt'].includes(extname(file.originalname).toLowerCase())) throw new BadRequestException('Chỉ nhận phụ đề .vtt hoặc .srt');
      let norm;
      try { norm = normalizeToVtt(await readFile(file.path, 'utf8')); } catch (e: any) { throw new BadRequestException(e.message); }
      if (a.durationSec && norm.cues[norm.cues.length - 1].start > a.durationSec + 1) throw new BadRequestException('Mốc thời gian trong phụ đề dài hơn video. Kiểm tra lại đúng file của video này chưa.');
      const key = `captions/${id}/${dto.lang}.vtt`;
      await storage().put(key, Buffer.from(norm.vtt, 'utf8'), 'text/vtt');
      await this.prisma.$transaction(async (tx) => {
        if (dto.isDefault) await tx.caption.updateMany({ where: { mediaAssetId: id }, data: { isDefault: false } });
        const first = !(await tx.caption.count({ where: { mediaAssetId: id, lang: { not: dto.lang } } }));
        await tx.caption.upsert({
          where: { mediaAssetId_lang: { mediaAssetId: id, lang: dto.lang } },
          update: { label: dto.label, storageKey: key, cueCount: norm.cues.length, ...(dto.isDefault ? { isDefault: true } : {}) },
          create: { id: newId(), mediaAssetId: id, lang: dto.lang, label: dto.label, storageKey: key, cueCount: norm.cues.length, isDefault: dto.isDefault ?? first },
        });
      });
      return this.get(id, u);
    } finally {
      await rm(file.path, { force: true });
    }
  }

  @Roles('INSTRUCTOR') @Delete(':id/captions/:captionId')
  async deleteCaption(@Param('id') id: string, @Param('captionId') captionId: string, @CurrentUser() u: AuthUser) {
    const a = await this.prisma.mediaAsset.findFirst({ where: { id, ...this.mine(u) } });
    if (!a) throw new NotFoundException('Không tìm thấy video');
    const c = await this.prisma.caption.findFirst({ where: { id: captionId, mediaAssetId: id } });
    if (!c) throw new NotFoundException('Không tìm thấy phụ đề');
    await this.prisma.caption.delete({ where: { id: captionId } });
    await storage().remove(c.storageKey).catch(() => {});
    return { ok: true };
  }

  /** Giảng viên chỉ thấy video mình tải lên; quản trị thấy tất cả. */
  private mine(u: AuthUser) {
    return u.role === 'INSTRUCTOR' ? { createdById: u.id } : {};
  }

  @Roles('INSTRUCTOR') @Get()
  async list(@CurrentUser() u: AuthUser) {
    return (await this.prisma.mediaAsset.findMany({ where: this.mine(u), orderBy: { createdAt: 'desc' }, take: 100, omit: { encKey: true }, include: { captions: { orderBy: { lang: 'asc' } } } })).map((a) => this.view(a));
  }

  @Roles('INSTRUCTOR') @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const a = await this.prisma.mediaAsset.findFirst({ where: { id, ...this.mine(u) }, omit: { encKey: true }, include: { captions: { orderBy: { lang: 'asc' } } } });
    if (!a) throw new NotFoundException('Không tìm thấy video');
    return this.view(a);
  }
}
