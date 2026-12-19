import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from './prisma.service.js';
import { newId } from './ids.js';
import type { AuthUser } from './auth.js';

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(actor: AuthUser | null, action: string, entity: string, entityId: string, data?: object, tx?: Tx) {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: { id: newId(), actorId: actor?.id, actorEmail: actor?.email, action, entity, entityId, data: (data ?? {}) as object },
    });
  }
}
