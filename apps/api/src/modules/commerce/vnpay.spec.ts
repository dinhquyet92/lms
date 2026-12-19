import { buildPaymentUrl, sign, verify, vnTime } from './vnpay.js';

describe('VNPay', () => {
  const secret = 'test-secret';

  it('ký và kiểm tra được chữ ký của chính mình', () => {
    const p = { vnp_Amount: '99000000', vnp_TxnRef: 'LMS-1', vnp_OrderInfo: 'Thanh toan don LMS-1' };
    const q = { ...p, vnp_SecureHash: sign(p, secret) };
    expect(verify(q, secret)).toBe(true);
  });

  it('từ chối khi số tiền bị sửa', () => {
    const p = { vnp_Amount: '99000000', vnp_TxnRef: 'LMS-1' };
    const q = { ...p, vnp_SecureHash: sign(p, secret), vnp_Amount: '100' };
    expect(verify(q, secret)).toBe(false);
  });

  it('URL thanh toán có số tiền ×100 và chữ ký hợp lệ', () => {
    const url = new URL(buildPaymentUrl({
      payUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', tmnCode: 'T1', secret,
      txnRef: 'LMS-2', amountVnd: 990000n, orderInfo: 'Thanh toan don LMS-2',
      returnUrl: 'http://localhost:3000/orders/LMS-2', ipAddr: '127.0.0.1', now: new Date('2026-12-19T00:00:00Z'),
    }));
    const q = Object.fromEntries(url.searchParams.entries());
    expect(q.vnp_Amount).toBe('99000000');
    expect(q.vnp_CreateDate).toBe('20261219070000');
    expect(verify(q, secret)).toBe(true);
  });

  it('giờ Việt Nam GMT+7', () => {
    expect(vnTime(new Date('2026-12-31T17:30:05Z'))).toBe('20270101003005');
  });
});
