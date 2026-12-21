/**
 * Phụ đề: nhận WebVTT hoặc SRT, kiểm tra và chuẩn hóa về WebVTT.
 * Chữ trong phụ đề được bỏ thẻ định dạng khi dựng bản chép lời.
 */
export interface Cue { start: number; end: number; text: string }

const TS = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{3})/;
const toSec = (m: RegExpMatchArray) => Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
const fmt = (s: number) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000), r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
};

export function parseCues(raw: string): Cue[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.length);
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const ma = a.match(TS), mb = b?.match(TS);
    if (!ma || !mb) continue;
    const start = toSec(ma), end = toSec(mb);
    if (!(end > start)) continue;
    const body = lines.slice(i + 1).join('\n').trim();
    if (body) cues.push({ start, end, text: body });
  }
  return cues;
}

/** Chuẩn hóa: trả về nội dung WebVTT và số câu. Ném lỗi nếu không đọc được câu nào. */
export function normalizeToVtt(raw: string): { vtt: string; cues: Cue[] } {
  const cues = parseCues(raw);
  if (!cues.length) throw new Error('Không đọc được câu phụ đề nào. File cần theo định dạng WebVTT (.vtt) hoặc SRT (.srt).');
  // Bỏ mọi thẻ trừ các thẻ định dạng WebVTT cơ bản
  const clean = (t: string) => t.replace(/<(?!\/?(?:b|i|u|v(?:\s[^>]*)?|c(?:\.[\w.-]+)?)>)[^>]*>/g, '');
  const vtt = 'WEBVTT\n\n' + cues.map((c) => `${fmt(c.start)} --> ${fmt(c.end)}\n${clean(c.text)}`).join('\n\n') + '\n';
  return { vtt, cues };
}

export const plainCueText = (t: string) => t.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

/** Mã ngôn ngữ cho phụ đề: hai hoặc ba chữ, có thể kèm vùng (vi, en, en-US). */
export const LANG_RE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
