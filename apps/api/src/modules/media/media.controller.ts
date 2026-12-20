import { BadRequestException, Controller, Get, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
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
    return { id: a.id, filename: a.filename, sizeBytes: a.sizeBytes, status: a.status, durationSec: a.durationSec, renditions: a.renditions, error: a.error, createdAt: a.createdAt };
  }

  /** Giảng viên chỉ thấy video mình tải lên; quản trị thấy tất cả. */
  private mine(u: AuthUser) {
    return u.role === 'INSTRUCTOR' ? { createdById: u.id } : {};
  }

  @Roles('INSTRUCTOR') @Get()
  async list(@CurrentUser() u: AuthUser) {
    return (await this.prisma.mediaAsset.findMany({ where: this.mine(u), orderBy: { createdAt: 'desc' }, take: 100, omit: { encKey: true } })).map((a) => this.view(a));
  }

  @Roles('INSTRUCTOR') @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const a = await this.prisma.mediaAsset.findFirst({ where: { id, ...this.mine(u) }, omit: { encKey: true } });
    if (!a) throw new NotFoundException('Không tìm thấy video');
    return this.view(a);
  }
}
