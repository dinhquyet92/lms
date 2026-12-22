import { describe, expect, it } from 'vitest';
import { allocate, applyCoupon, bundleLines, PricingError, retailLines, sumOf } from './pricing.js';

const c = (id: string, p: number) => ({ id, title: id, priceVnd: BigInt(p) });

describe('chia tiền theo tỉ lệ', () => {
  it('tổng các phần luôn bằng tổng', () => {
    for (const [t, ws] of [[1000, [1, 1, 1]], [1690000, [990000, 890000]], [7, [3, 3, 1]], [5, [0, 0]]] as const) {
      const parts = allocate(BigInt(t), ws.map(BigInt));
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(BigInt(t));
    }
  });
  it('giá combo chia theo giá niêm yết', () => {
    const ls = bundleLines([c('a', 990000), c('b', 890000)], 1690000n);
    expect(sumOf(ls, 'priceVnd')).toBe(1690000n);
    expect(ls[0].priceVnd).toBeGreaterThan(ls[1].priceVnd);
    expect(ls[0].listPriceVnd).toBe(990000n);
  });
});

describe('mã giảm giá', () => {
  const base = { code: 'X', percentOff: 0, amountOffVnd: null, minOrderVnd: 0n, courseIds: [] as string[] };
  it('phần trăm trên cả đơn, chia đủ cho từng dòng', () => {
    const r = applyCoupon(retailLines([c('a', 990000), c('b', 790000)]), { ...base, percentOff: 20 });
    expect(r.discountVnd).toBe(356000n);
    expect(sumOf(r.lines, 'discountVnd')).toBe(356000n);
    expect(sumOf(r.lines, 'netVnd')).toBe(1780000n - 356000n);
  });
  it('mã theo khóa chỉ giảm trên khóa đó', () => {
    const r = applyCoupon(retailLines([c('a', 990000), c('b', 790000)]), { ...base, percentOff: 50, courseIds: ['b'] });
    expect(r.lines[0].discountVnd).toBe(0n);
    expect(r.lines[1].discountVnd).toBe(395000n);
  });
  it('số tiền cố định không vượt giá', () => {
    const r = applyCoupon(retailLines([c('a', 50000)]), { ...base, amountOffVnd: 100000n });
    expect(r.discountVnd).toBe(50000n);
    expect(r.lines[0].netVnd).toBe(0n);
  });
  it('đơn tối thiểu và khóa không thuộc mã thì từ chối', () => {
    expect(() => applyCoupon(retailLines([c('a', 400000)]), { ...base, amountOffVnd: 100000n, minOrderVnd: 500000n })).toThrow(PricingError);
    expect(() => applyCoupon(retailLines([c('a', 400000)]), { ...base, percentOff: 10, courseIds: ['z'] })).toThrow(/không áp dụng/);
  });
});
