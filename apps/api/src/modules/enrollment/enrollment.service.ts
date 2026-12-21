import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../common/prisma.service.js';
import { newId } from '../../common/ids.js';
import type { EnrollmentSource } from '../../generated/prisma/enums.js';

export interface GrantInput {
  userId: string;
  courseId: string;
  orgId: string;
  source: EnrollmentSource;
  sourceRef: string;
  expiresAt?: Date | null;
}

/**
 * Dịch vụ cấp quyền học duy nhất. Mọi nguồn (miễn phí, mua lẻ, dự án, mã kích hoạt, cấp tay)
 * đều đi qua đây; trang học và trình phát chỉ hỏi hasAccess(), không cần biết ai trả tiền.
 */
@Injectable()
export class EnrollmentService {
  constructor(private prisma: PrismaService) {}

  /**
   * Lũy đẳng: cấp lại cùng nguồn không tạo bản ghi trùng (khóa duy nhất user+course+source+ref).
   * Quyền từ đơn mua đã bị thu hồi (hoàn tiền) thì không mở lại: mua lại là một đơn mới với mã khác.
   */
  async grant(input: GrantInput, tx?: Tx) {
    const db = tx ?? this.prisma;
    const keep = input.source === 'PURCHASE';
    return db.enrollment.upsert({
      where: {
        userId_courseId_source_sourceRef: {
          userId: input.userId, courseId: input.courseId, source: input.source, sourceRef: input.sourceRef,
        },
      },
      update: keep ? {} : { revokedAt: null, expiresAt: input.expiresAt ?? null },
      create: { id: newId(), ...input, expiresAt: input.expiresAt ?? null },
    });
  }

  private activeWhere(now = new Date()) {
    return {
      revokedAt: null,
      startsAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    };
  }

  async hasAccess(userId: string, courseId: string): Promise<boolean> {
    const n = await this.prisma.enrollment.count({ where: { userId, courseId, ...this.activeWhere() } });
    return n > 0;
  }

  async activeForUser(userId: string) {
    return this.prisma.enrollment.findMany({
      where: { userId, ...this.activeWhere() },
      include: { course: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeByRef(source: EnrollmentSource, sourceRef: string, tx?: Tx) {
    const db = tx ?? this.prisma;
    return db.enrollment.updateMany({ where: { source, sourceRef, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}
