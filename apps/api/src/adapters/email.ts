import nodemailer from 'nodemailer';
import { newId } from '../common/ids.js';

export interface EmailMessage { to: string; subject: string; text: string }
export interface EmailSender { readonly driver: string; send(m: EmailMessage, db: any): Promise<void> }

/** Demo: ghi vào bảng OutgoingEmail, xem ở back-office mục Hộp thư. */
export class MailboxSender implements EmailSender {
  readonly driver = 'mailbox';
  async send(m: EmailMessage, db: any) {
    await db.outgoingEmail.create({ data: { id: newId(), to: m.to, subject: m.subject, body: m.text } });
  }
}

/** Chạy thật: SMTP (máy chủ mail nội bộ, hoặc dịch vụ như Amazon SES, SendGrid qua SMTP). */
export class SmtpSender implements EmailSender {
  readonly driver = 'smtp';
  private t = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  constructor(private from = process.env.SMTP_FROM ?? 'LMS <no-reply@example.com>') {}
  async send(m: EmailMessage, db: any) {
    await this.t.sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text });
    // Lưu bản sao để tra cứu, nhưng che liên kết có mã bí mật (đặt mật khẩu, xác minh email, lời mời):
    // người xem hộp thư trong trang quản trị không dùng được liên kết của người khác
    await new MailboxSender().send({ ...m, text: maskSecrets(m.text) }, db);
  }
}

/** Che phần mã trong đường dẫn (đoạn 20 ký tự trở lên gồm chữ, số, gạch): /setup/abc...xyz thành /setup/[đã che]. */
export const maskSecrets = (text: string) => text.replace(/(\/)[A-Za-z0-9_-]{20,}(?=[\s?#)"'.,]|$)/g, '$1[đã che]');

let inst: EmailSender | null = null;
export const emailSender = (): EmailSender => (inst ??= process.env.EMAIL_DRIVER === 'smtp' ? new SmtpSender() : new MailboxSender());
