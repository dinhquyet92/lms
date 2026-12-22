import { invoiceLines, splitVat } from './invoice.js';

describe('Hóa đơn', () => {
  it('không chịu thuế và 0%: không có tiền thuế', () => {
    expect(splitVat(790_000n, 'KCT')).toEqual({ amountBeforeVatVnd: 790_000n, vatVnd: 0n });
    expect(splitVat(790_000n, '0')).toEqual({ amountBeforeVatVnd: 790_000n, vatVnd: 0n });
  });

  it('tách thuế từ giá đã gồm thuế, cộng lại đúng tổng', () => {
    const a = splitVat(1_100_000n, '10');
    expect(a).toEqual({ amountBeforeVatVnd: 1_000_000n, vatVnd: 100_000n });
    for (const [t, r] of [[790_000n, '8'], [632_000n, '5'], [999_999n, '10'], [1n, '8']] as const) {
      const x = splitVat(t, r);
      expect(x.amountBeforeVatVnd + x.vatVnd).toBe(t);
    }
    expect(splitVat(790_000n, '8')).toEqual({ amountBeforeVatVnd: 731_481n, vatVnd: 58_519n });
  });

  it('có dòng chiết khấu thương mại khi dùng mã giảm giá', () => {
    const l = invoiceLines([{ titleSnapshot: 'Khóa A', priceVnd: 790_000n }], 158_000n, 'GIAM20');
    expect(l).toEqual([
      { name: 'Khóa A', amountVnd: 790_000n, kind: 'item' },
      { name: 'Chiết khấu thương mại (mã GIAM20)', amountVnd: -158_000n, kind: 'discount' },
    ]);
    expect(l.reduce((s, x) => s + x.amountVnd, 0n)).toBe(632_000n);
    expect(invoiceLines([{ titleSnapshot: 'Khóa A', priceVnd: 1n }], 0n, null)).toHaveLength(1);
  });
});
