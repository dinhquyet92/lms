import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { loadZipSafely, ZipLimitError, type ZipLimits } from './zip-limits.js';

const LIM: ZipLimits = { maxFiles: 10, maxTotalBytes: 20 * 1024 * 1024, maxEntryBytes: 10 * 1024 * 1024, maxRatio: 200 };

async function zipOf(files: Record<string, Buffer | string>) {
  const z = new JSZip();
  for (const [k, v] of Object.entries(files)) z.file(k, v);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
}

/** Ghi đè kích thước giải nén khai trong header (zip "nói dối"), như tệp zip bomb thật. */
function lieAboutSizes(buf: Buffer) {
  const b = Buffer.from(buf);
  for (let i = 0; i < b.length - 4; i++) {
    const sig = b.readUInt32LE(i);
    if (sig === 0x04034b50) b.writeUInt32LE(1, i + 22); // local file header
    if (sig === 0x02014b50) b.writeUInt32LE(1, i + 24); // central directory
  }
  return b;
}

describe('zip-limits', () => {
  it('nhận gói bình thường và trả tổng dung lượng thật', async () => {
    const { totalBytes } = await loadZipSafely(await zipOf({ 'a.txt': 'xin chào', 'b/c.html': '<p>hi</p>' }), LIM);
    expect(totalBytes).toBe(Buffer.byteLength('xin chào') + 9);
  });
  it('từ chối gói quá nhiều tệp', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 11; i++) files[`f${i}.txt`] = 'x';
    await expect(loadZipSafely(await zipOf(files), LIM)).rejects.toThrow(/quá 10 tệp/);
  });
  it('từ chối tỉ lệ nén bất thường', async () => {
    await expect(loadZipSafely(await zipOf({ 'z.bin': Buffer.alloc(8 * 1024 * 1024) }), LIM)).rejects.toThrow(ZipLimitError);
  });
  it('bắt được zip khai sai kích thước, dừng sớm không giải nén hết', async () => {
    const bomb = lieAboutSizes(await zipOf({ 'z.bin': Buffer.alloc(60 * 1024 * 1024) }));
    const before = process.memoryUsage().rss;
    await expect(loadZipSafely(bomb, { ...LIM, maxRatio: 1e9 })).rejects.toThrow(/lớn hơn 10 MB/);
    expect(process.memoryUsage().rss - before).toBeLessThan(40 * 1024 * 1024);
  }, 30_000);
  it('báo tệp hỏng thay vì sập', async () => {
    await expect(loadZipSafely(Buffer.from('không phải zip'), LIM)).rejects.toThrow(ZipLimitError);
  });
});
