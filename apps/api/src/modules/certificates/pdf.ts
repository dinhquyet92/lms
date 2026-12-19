import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const FONT_CANDIDATES = [
  process.env.CERT_FONT, process.env.CERT_FONT_BOLD,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/dejavu/DejaVuSans.ttf',
].filter(Boolean) as string[];
const BOLD_CANDIDATES = [
  process.env.CERT_FONT_BOLD, '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
].filter(Boolean) as string[];

export interface CertData { code: string; learnerName: string; courseTitle: string; instructor: string; hours: number; issuedAt: Date; verifyUrl: string }

/** Chứng chỉ PDF khổ A4 ngang, có mã QR dẫn tới trang xác minh công khai. Cần phông có dấu tiếng Việt. */
export async function renderCertificate(d: CertData): Promise<Buffer> {
  const regular = FONT_CANDIDATES.find((f) => existsSync(f));
  const bold = BOLD_CANDIDATES.find((f) => existsSync(f)) ?? regular;
  if (!regular) throw new Error('Không tìm thấy phông chữ tiếng Việt cho chứng chỉ (đặt CERT_FONT)');
  const qr = await QRCode.toBuffer(d.verifyUrl, { margin: 0, width: 220 });
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Chứng chỉ ${d.code}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  doc.registerFont('R', regular).registerFont('B', bold!);
  const W = doc.page.width, H = doc.page.height;
  doc.rect(0, 0, W, H).fill('#ffffff');
  doc.rect(0, 0, 18, H).fill('#0b57d0');
  doc.rect(36, 36, W - 72, H - 72).lineWidth(1).strokeColor('#d7dce3').stroke();
  doc.fillColor('#0b57d0').font('B').fontSize(14).text('HỌC VIỆN LMS', 72, 72);
  doc.fillColor('#5f6673').font('R').fontSize(12).text('CHỨNG CHỈ HOÀN THÀNH KHÓA HỌC', 72, 92);
  doc.fillColor('#5f6673').fontSize(13).text('Chứng nhận', 72, 160);
  doc.fillColor('#121417').font('B').fontSize(38).text(d.learnerName, 72, 182, { width: W - 340 });
  doc.fillColor('#5f6673').font('R').fontSize(13).text('đã hoàn thành khóa học', 72, doc.y + 10);
  doc.fillColor('#121417').font('B').fontSize(24).text(d.courseTitle, 72, doc.y + 6, { width: W - 340 });
  doc.fillColor('#5f6673').font('R').fontSize(12)
    .text(`Giảng viên: ${d.instructor}    ·    Thời lượng: ${d.hours} giờ    ·    Ngày cấp: ${d.issuedAt.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, 72, doc.y + 16);
  doc.image(qr, W - 72 - 140, H - 72 - 180, { width: 140 });
  doc.fillColor('#5f6673').fontSize(10).text('Quét để xác minh', W - 72 - 140, H - 72 - 32, { width: 140, align: 'center' });
  doc.fillColor('#121417').font('B').fontSize(11).text(`Mã chứng chỉ: ${d.code}`, 72, H - 72 - 40);
  doc.fillColor('#5f6673').font('R').fontSize(10).text(d.verifyUrl, 72, H - 72 - 22);
  doc.end();
  return done;
}
