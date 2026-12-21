import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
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
import { probe } from './transcode.js';

const ALLOWED = ['.mp4', '.mov', '.mkv', '.webm', '.m4v'];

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
      try { await probe(file.path); } catch (e: any) { throw new BadRequestException(`File không phải video hợp lệ: ${e.message}`); }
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
