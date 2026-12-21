import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/auth.js';
import { PrismaService } from '../../common/prisma.service.js';
import { storage } from '../../adapters/storage.js';

@Controller()
export class ContentController {
  constructor(private prisma: PrismaService) {}

  /**
   * Ảnh chèn trong bài đọc. Mã ảnh là UUID ngẫu nhiên, không liệt kê được; ảnh không mang dữ liệu người học
   * nên phục vụ công khai để trình duyệt và CDN đệm được.
   */
  @Public() @Get('content-images/:id')
  async image(@Param('id') id: string, @Res() res: Response) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException();
    const img = await this.prisma.contentImage.findUnique({ where: { id } });
    if (!img) throw new NotFoundException();
    res.type(img.mime).setHeader('Cache-Control', 'public, max-age=86400, immutable').setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    (await storage().get(img.storageKey)).pipe(res);
  }
}
