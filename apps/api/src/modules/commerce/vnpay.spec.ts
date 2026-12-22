import { createHmac } from 'node:crypto';
import { buildPaymentUrl, sign, signQueryRequest, signQueryResponse, verify, verifyQueryResponse, vnTime } from './vnpay.js';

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

describe('VNPay querydr', () => {
  const secret = 'test-secret';
  const res = { vnp_ResponseId: 'r1', vnp_Command: 'querydr', vnp_ResponseCode: '00', vnp_Message: 'OK', vnp_TmnCode: 'DEMO0001', vnp_TxnRef: 'LMS1',
    vnp_Amount: '79000000', vnp_BankCode: 'NCB', vnp_PayDate: '20261222100000', vnp_TransactionNo: '14000001', vnp_TransactionType: '01', vnp_TransactionStatus: '00', vnp_OrderInfo: 'x' };

  it('nhận phản hồi có chữ ký đúng, kể cả khi thiếu trường khuyến mãi', () => {
    expect(verifyQueryResponse({ ...res, vnp_SecureHash: signQueryResponse(res, secret) }, secret)).toBe(true);
  });

  it('từ chối phản hồi bị sửa trạng thái hoặc không có chữ ký', () => {
    const h = signQueryResponse(res, secret);
    expect(verifyQueryResponse({ ...res, vnp_TransactionStatus: '02', vnp_SecureHash: h }, secret)).toBe(false);
    expect(verifyQueryResponse({ ...res }, secret)).toBe(false);
  });

  it('chữ ký yêu cầu nối các trường theo đúng thứ tự tài liệu', () => {
    const b = { vnp_RequestId: '1', vnp_Version: '2.1.0', vnp_Command: 'querydr', vnp_TmnCode: 'T', vnp_TxnRef: 'R', vnp_TransactionDate: '20261222100000', vnp_CreateDate: '20261222100500', vnp_IpAddr: '127.0.0.1', vnp_OrderInfo: 'x' };
    const want = createHmac('sha512', secret).update('1|2.1.0|querydr|T|R|20261222100000|20261222100500|127.0.0.1|x').digest('hex');
    expect(signQueryRequest(b, secret)).toBe(want);
  });
});
