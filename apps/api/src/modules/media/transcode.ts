import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Storage } from '../../adapters/storage.js';

const run = promisify(execFile);

export interface ProbeResult { durationSec: number; width: number; height: number; hasAudio: boolean }

/** Kiểm tra đúng là video bằng ffprobe; từ chối file lạ. */
export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  const j = JSON.parse(stdout);
  const v = j.streams?.find((s: any) => s.codec_type === 'video');
  if (!v) throw new Error('File không có luồng video');
  const durationSec = Math.round(Number(j.format?.duration ?? 0));
  if (!durationSec) throw new Error('Không đọc được thời lượng video');
  return { durationSec, width: v.width, height: v.height, hasAudio: !!j.streams.find((s: any) => s.codec_type === 'audio') };
}

const RENDITIONS = [
  { name: '360p', height: 360, vbit: '800k' },
  { name: '720p', height: 720, vbit: '2500k' },
];

/**
 * Chuyển mã sang HLS nhiều chất lượng, mã hóa AES-128 (một khóa cho mỗi video).
 * Kết quả trong kho file: <prefix>/master.m3u8, <prefix>/v0/index.m3u8, <prefix>/v0/seg_000.ts, ...
 * Khóa giải mã KHÔNG được ghi vào kho file: hàm trả khóa về để người gọi mã hóa bằng khóa chủ và lưu vào cơ sở dữ liệu.
 */
export async function transcodeToHls(storage: Storage, originalKey: string, prefix: string) {
  const work = await mkdtemp(join(tmpdir(), 'lms-hls-'));
  try {
    const src = join(work, 'source');
    await pipeline(await storage.get(originalKey), createWriteStream(src));
    const info = await probe(src);
    const rends = RENDITIONS.filter((r, i) => i === 0 || r.height <= Math.max(info.height, 360));
    const out = join(work, 'out');
    const key = randomBytes(16);
    await writeFile(join(work, 'enc.key'), key);
    await writeFile(join(work, 'keyinfo'), `enc.key\n${join(work, 'enc.key')}\n${randomBytes(16).toString('hex')}\n`);

    const split = `[0:v]split=${rends.length}${rends.map((_, i) => `[s${i}]`).join('')}`;
    const scales = rends.map((r, i) => `[s${i}]scale=-2:${r.height}[o${i}]`).join(';');
    const args = ['-y', '-loglevel', 'error', '-i', src, '-filter_complex', `${split};${scales}`];
    rends.forEach((r, i) => args.push('-map', `[o${i}]`, `-c:v:${i}`, 'libx264', `-b:v:${i}`, r.vbit, '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '48', '-sc_threshold', '0'));
    if (info.hasAudio) rends.forEach(() => args.push('-map', '0:a:0'));
    if (info.hasAudio) args.push('-c:a', 'aac', '-b:a', '128k');
    const vsm = rends.map((_, i) => (info.hasAudio ? `v:${i},a:${i}` : `v:${i}`)).join(' ');
    args.push('-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_key_info_file', join(work, 'keyinfo'),
      '-hls_segment_filename', join(out, 'v%v', 'seg_%03d.ts'), '-master_pl_name', 'master.m3u8', '-var_stream_map', vsm, join(out, 'v%v', 'index.m3u8'));
    await run('ffmpeg', args, { maxBuffer: 10 * 1024 * 1024 });

    // Tải toàn bộ kết quả lên kho file
    await storage.removePrefix(prefix);
    const walk = async (dir: string): Promise<string[]> => (await Promise.all((await readdir(dir, { withFileTypes: true })).map((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])))).flat();
    for (const f of await walk(out)) {
      await storage.put(`${prefix}/${relative(out, f)}`, await readFile(f), f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t');
    }
    return { durationSec: info.durationSec, renditions: rends.map((r) => r.name), key };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
