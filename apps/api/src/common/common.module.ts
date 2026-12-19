import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { AuditService } from './audit.service.js';
import { OutboxService } from './outbox.service.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  providers: [PrismaService, AuditService, OutboxService, RedisService],
  exports: [PrismaService, AuditService, OutboxService, RedisService],
})
export class CommonModule {}
