import { Injectable } from '@nestjs/common';
import type { Tx } from './prisma.service.js';
import { newId } from './ids.js';

export type DomainEvent =
  | { type: 'OrderPaid'; payload: { orderId: string } }
  | { type: 'EmailRequested'; payload: { to: string; subject: string; body: string } };

/**
 * Transactional outbox: sự kiện được ghi CÙNG giao dịch với thay đổi nghiệp vụ.
 * Worker đọc outbox và đẩy vào hàng đợi BullMQ, nên tắt máy giữa chừng không mất sự kiện.
 */
@Injectable()
export class OutboxService {
  async add(tx: Tx, ev: DomainEvent) {
    await tx.outboxEvent.create({ data: { id: newId(), type: ev.type, payload: ev.payload } });
  }
}
