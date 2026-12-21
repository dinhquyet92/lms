import { describe, expect, it } from 'vitest';
import { creditFor, orMaps, setRange, watchedPercent, watchedSeconds } from './watch.js';

describe('ghi nhận thời gian xem', () => {
  it('tính đoạn đã xem khi tiến lên đúng nhịp thời gian thực', () => {
    expect(creditFor({ pos: 0, at: 0 }, 15, 15_000)).toEqual([0, 15]);
    expect(creditFor({ pos: 0, at: 0 }, 30, 15_000)).toEqual([0, 30]); // tốc độ 2x
  });
  it('không tính khi tua tới, lùi lại hoặc gửi nhịp dồn dập', () => {
    expect(creditFor({ pos: 0, at: 0 }, 300, 15_000)).toBeNull();
    expect(creditFor({ pos: 40, at: 0 }, 20, 15_000)).toBeNull();
    expect(creditFor({ pos: 0, at: 0 }, 15, 100)).toBeNull();
    expect(creditFor(null, 15, 15_000)).toBeNull();
  });
  it('bitmap: xem lại một đoạn không tính hai lần, hợp hai nguồn đúng', () => {
    let m = setRange(Buffer.alloc(0), 0, 20);
    m = setRange(m, 10, 20);
    expect(watchedSeconds(m, 40)).toBe(20);
    expect(watchedPercent(m, 40)).toBe(50);
    const both = orMaps(m, setRange(Buffer.alloc(0), 20, 40));
    expect(watchedPercent(both, 40)).toBe(100);
    expect(watchedSeconds(setRange(Buffer.alloc(0), 0, 100), 36)).toBe(36);
  });
});
