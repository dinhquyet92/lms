/**
 * Tính tiền một đơn nhiều dòng: giá combo chia cho từng khóa, mã giảm giá chia cho các dòng được áp dụng.
 * Mọi số tiền là đồng (BigInt), tổng các dòng luôn bằng đúng tổng đơn để hóa đơn, báo cáo theo khóa và hoàn tiền khớp nhau.
 */
export interface PriceLine {
  courseId: string;
  title: string;
  /** Giá niêm yết của khóa */
  listPriceVnd: bigint;
  /** Giá bán của dòng trước mã giảm giá */
  priceVnd: bigint;
  discountVnd: bigint;
  netVnd: bigint;
}

export interface CouponRule {
  code: string;
  percentOff: number;
  amountOffVnd: bigint | null;
  minOrderVnd: bigint;
  courseIds: string[];
}

export class PricingError extends Error {}

/** Chia `total` theo tỉ lệ `weights` (chia lấy phần nguyên, phần dư dồn cho các dòng có phần lẻ lớn nhất). */
export function allocate(total: bigint, weights: bigint[]): bigint[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum === 0n) {
    // Mọi dòng giá 0: chia đều
    const base = total / BigInt(weights.length);
    const out = weights.map(() => base);
    for (let i = 0; i < Number(total - base * BigInt(weights.length)); i++) out[i] += 1n;
    return out;
  }
  const raw = weights.map((w) => ({ q: (total * w) / sum, r: (total * w) % sum }));
  let rest = total - raw.reduce((a, x) => a + x.q, 0n);
  const order = raw.map((x, i) => ({ i, r: x.r })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const out = raw.map((x) => x.q);
  for (const { i } of order) { if (rest <= 0n) break; out[i] += 1n; rest -= 1n; }
  return out;
}

/** Dòng giá lẻ: mỗi khóa bán đúng giá niêm yết. */
export function retailLines(courses: { id: string; title: string; priceVnd: bigint }[]): PriceLine[] {
  return courses.map((c) => ({ courseId: c.id, title: c.title, listPriceVnd: c.priceVnd, priceVnd: c.priceVnd, discountVnd: 0n, netVnd: c.priceVnd }));
}

/** Dòng giá combo: giá combo chia cho các khóa theo tỉ lệ giá niêm yết. */
export function bundleLines(courses: { id: string; title: string; priceVnd: bigint }[], bundlePriceVnd: bigint): PriceLine[] {
  const parts = allocate(bundlePriceVnd, courses.map((c) => c.priceVnd));
  return courses.map((c, i) => ({ courseId: c.id, title: c.title, listPriceVnd: c.priceVnd, priceVnd: parts[i], discountVnd: 0n, netVnd: parts[i] }));
}

/**
 * Áp mã giảm giá lên các dòng. Mã có danh sách khóa thì chỉ giảm trên các dòng thuộc danh sách đó.
 * Giảm theo phần trăm tính trên tổng phần được áp dụng; giảm số tiền cố định không vượt quá phần đó.
 */
export function applyCoupon(lines: PriceLine[], rule: CouponRule): { lines: PriceLine[]; discountVnd: bigint; eligibleVnd: bigint } {
  const eligibleIdx = lines.map((l, i) => (rule.courseIds.length === 0 || rule.courseIds.includes(l.courseId) ? i : -1)).filter((i) => i >= 0);
  if (!eligibleIdx.length) throw new PricingError('Mã giảm giá không áp dụng cho khóa học trong đơn');
  const eligibleVnd = eligibleIdx.reduce((a, i) => a + lines[i].priceVnd, 0n);
  if (eligibleVnd < rule.minOrderVnd) throw new PricingError(`Mã giảm giá cần đơn từ ${rule.minOrderVnd.toLocaleString('vi-VN')} đ`);
  let discount = rule.amountOffVnd != null && rule.amountOffVnd > 0n
    ? rule.amountOffVnd
    : (eligibleVnd * BigInt(Math.max(0, Math.min(100, rule.percentOff)))) / 100n;
  if (discount > eligibleVnd) discount = eligibleVnd;
  const parts = allocate(discount, eligibleIdx.map((i) => lines[i].priceVnd));
  const out = lines.map((l) => ({ ...l }));
  eligibleIdx.forEach((li, k) => { out[li].discountVnd = parts[k]; out[li].netVnd = out[li].priceVnd - parts[k]; });
  return { lines: out, discountVnd: discount, eligibleVnd };
}

export const sumOf = (lines: PriceLine[], k: 'priceVnd' | 'discountVnd' | 'netVnd' | 'listPriceVnd') => lines.reduce((a, l) => a + l[k], 0n);
