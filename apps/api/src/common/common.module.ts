import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { AuditService } from './audit.service.js';
import { OutboxService } from './outbox.service.js';

@Global()
@Module({
  providers: [PrismaService, AuditService, OutboxService],
  exports: [PrismaService, AuditService, OutboxService],
})
export class CommonModule {}
