/**
 * Sinh chuỗi VietQR (chuẩn EMVCo QR của NAPAS) tại chỗ, không gọi dịch vụ ngoài.
 * Ứng dụng ngân hàng quét sẽ điền sẵn ngân hàng, số tài khoản, số tiền và nội dung.
 */
const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;

export function crc16ccitt(s: string): string {
  let crc = 0xffff;
  for (const b of Buffer.from(s, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function vietqrPayload(i: { bankBin: string; accountNo: string; amountVnd: bigint | number; addInfo: string }): string {
  const beneficiary = tlv('00', i.bankBin) + tlv('01', i.accountNo);
  const merchant = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA'); // chuyển nhanh đến tài khoản
  const info = i.addInfo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 50);
  const body = tlv('00', '01') + tlv('01', '12') + tlv('38', merchant) + tlv('53', '704') + tlv('54', String(i.amountVnd)) + tlv('58', 'VN') + tlv('62', tlv('08', info)) + '6304';
  return body + crc16ccitt(body);
}
