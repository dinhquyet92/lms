import JSZip from 'jszip';

/**
 * Chống "zip bomb": số liệu dung lượng ghi trong tệp zip do người tạo tệp tự khai, có thể sai.
 * Ở đây giải nén thật từng tệp theo luồng (từng khúc nhỏ), đếm số byte sinh ra, dừng ngay khi vượt hạn mức,
 * nên bộ nhớ không phình theo dung lượng giải nén. Gọi ngay sau JSZip.loadAsync, trước khi đọc bất kỳ tệp nào.
 * Sau khi qua kiểm tra, mỗi tệp đã biết kích thước thật nên đọc lại bằng async('nodebuffer') là an toàn.
 */
export interface ZipLimits {
  /** Số tệp tối đa (không tính thư mục) */
  maxFiles: number;
  /** Tổng dung lượng giải nén tối đa (byte) */
  maxTotalBytes: number;
  /** Dung lượng giải nén tối đa của một tệp (byte) */
  maxEntryBytes: number;
  /** Tỉ lệ giải nén/nén tối đa của cả gói */
  maxRatio: number;
}

export class ZipLimitError extends Error {}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** Giải nén một tệp theo luồng, chỉ đếm byte, bỏ dữ liệu; dừng khi vượt `budget`. */
function measureEntry(entry: JSZip.JSZipObject, budget: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let n = 0;
    let done = false;
    // internalStream có trong JSZip 3 nhưng thiếu trong khai báo kiểu
    const s = (entry as any).internalStream('uint8array');
    s.on('data', (chunk: Uint8Array) => {
      if (done) return;
      n += chunk.length;
      if (n > budget) {
        done = true;
        s.pause();
        reject(new ZipLimitError('over'));
      }
    })
      .on('error', (e: Error) => { if (!done) { done = true; reject(e); } })
      .on('end', () => { if (!done) { done = true; resolve(n); } })
      .resume();
  });
}

/** Kiểm tra số tệp và dung lượng giải nén thật của cả gói. Trả về tổng dung lượng giải nén. */
export async function assertZipWithinLimits(zip: JSZip, compressedBytes: number, limits: ZipLimits): Promise<number> {
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (entries.length > limits.maxFiles) throw new ZipLimitError(`Gói có quá ${limits.maxFiles} tệp`);
  let total = 0;
  for (const e of entries) {
    const caps = {
      entry: limits.maxEntryBytes,
      total: limits.maxTotalBytes - total,
      ratio: Math.max(0, limits.maxRatio * compressedBytes - total),
    };
    const budget = Math.min(caps.entry, caps.total, caps.ratio);
    try {
      total += await measureEntry(e, budget);
    } catch (err) {
      if (!(err instanceof ZipLimitError)) throw new ZipLimitError('Tệp zip bị hỏng, không giải nén được');
      if (budget === caps.ratio) throw new ZipLimitError('Tỉ lệ nén bất thường, gói bị từ chối');
      if (budget === caps.entry) throw new ZipLimitError(`Có tệp trong gói lớn hơn ${mb(limits.maxEntryBytes)} khi giải nén`);
      throw new ZipLimitError(`Gói khi giải nén lớn hơn ${mb(limits.maxTotalBytes)}`);
    }
  }
  return total;
}

/** Mở tệp zip và kiểm tra hạn mức; lỗi định dạng hay vượt hạn mức đều thành ZipLimitError có lời giải thích. */
export async function loadZipSafely(buf: Buffer, limits: ZipLimits, badFormatMessage = 'Tệp không phải tệp .zip hợp lệ'): Promise<{ zip: JSZip; totalBytes: number }> {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(buf); } catch { throw new ZipLimitError(badFormatMessage); }
  const totalBytes = await assertZipWithinLimits(zip, buf.length, limits);
  return { zip, totalBytes };
}

/** Hạn mức cho tệp Office (.xlsx) và gói câu hỏi nhỏ. */
export const SMALL_ZIP: ZipLimits = { maxFiles: 2000, maxTotalBytes: 100 * 1024 * 1024, maxEntryBytes: 50 * 1024 * 1024, maxRatio: 200 };

/** Kiểm tra tệp .xlsx (thực chất là zip) trước khi đưa cho ExcelJS, vì ExcelJS giải nén cả tệp vào bộ nhớ. */
export async function assertXlsxSafe(buf: Buffer) {
  await loadZipSafely(buf, SMALL_ZIP, 'Không đọc được tệp Excel. Hãy dùng tệp .xlsx');
}

/**
 * Chỉ cho một việc nhập tệp nặng (gói nội dung, Common Cartridge, ngân hàng câu hỏi, Excel) chạy cùng lúc
 * trong mỗi tiến trình API, để vài người tải cùng lúc không làm cạn bộ nhớ.
 */
let chain: Promise<unknown> = Promise.resolve();
export function withImportSlot<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}
