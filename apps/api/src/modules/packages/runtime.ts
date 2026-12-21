/**
 * Môi trường chạy SCORM (RTE): quy tắc dữ liệu cmi.* phía máy chủ.
 * Phía trình duyệt (trang bọc gói) giữ bản sao dữ liệu để GetValue trả lời ngay, rồi gửi Commit về máy chủ;
 * máy chủ chỉ nhận các phần tử ghi được, giới hạn độ dài, và tự tính trạng thái hoàn thành, điểm.
 */
export type Ver = 'SCORM12' | 'SCORM2004';

const LEN = { location: 1000, suspend: 64000, generic: 4000 };
const STATUS12 = ['passed', 'completed', 'failed', 'incomplete', 'browsed', 'not attempted'];
const COMPLETION = ['completed', 'incomplete', 'not attempted', 'unknown'];
const SUCCESS = ['passed', 'failed', 'unknown'];

/** Các phần tử người học (nội dung) được ghi, lưu lại giữa các lần học. */
const WRITABLE: Record<Ver, RegExp[]> = {
  SCORM12: [
    /^cmi\.core\.(lesson_location|lesson_status|exit|session_time)$/, /^cmi\.core\.score\.(raw|min|max)$/, /^cmi\.(suspend_data|comments)$/,
    /^cmi\.student_preference\.(audio|language|speed|text)$/,
    /^cmi\.objectives\.\d+\.(id|status|score\.(raw|min|max))$/,
    /^cmi\.interactions\.\d+\.(id|time|type|weighting|student_response|result|latency|objectives\.\d+\.id|correct_responses\.\d+\.pattern)$/,
  ],
  SCORM2004: [
    /^cmi\.(location|completion_status|success_status|exit|session_time|suspend_data|progress_measure)$/, /^cmi\.score\.(scaled|raw|min|max)$/,
    /^cmi\.learner_preference\.(audio_level|language|delivery_speed|audio_captioning)$/,
    /^cmi\.comments_from_learner\.\d+\.(comment|location|timestamp)$/,
    /^cmi\.objectives\.\d+\.(id|success_status|completion_status|progress_measure|description|score\.(scaled|raw|min|max))$/,
    /^cmi\.interactions\.\d+\.(id|type|timestamp|weighting|learner_response|result|latency|description|objectives\.\d+\.id|correct_responses\.\d+\.pattern)$/,
    /^adl\.nav\.request$/,
  ],
};
/** Không lưu sang lần sau: chỉ có ý nghĩa trong phiên. */
const SESSION_ONLY = /(^cmi\.core\.(exit|session_time)$)|(^cmi\.(exit|session_time)$)|(^adl\.nav\.request$)/;

export const isWritable = (v: Ver, k: string) => WRITABLE[v].some((r) => r.test(k));

/** Lọc dữ liệu gửi lên: chỉ phần tử ghi được, giá trị là chuỗi, cắt độ dài, kiểm tra từ vựng của trường trạng thái. */
export function sanitize(v: Ver, data: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, raw] of Object.entries(data ?? {})) {
    if (++n > 3000) break;
    if (typeof k !== 'string' || k.length > 200 || !isWritable(v, k)) continue;
    const val = String(raw ?? '');
    const max = /suspend_data$/.test(k) ? LEN.suspend : /location$/.test(k) ? LEN.location : LEN.generic;
    if (val.length > max) continue;
    if (k === 'cmi.core.lesson_status' && !STATUS12.includes(val)) continue;
    if (k === 'cmi.completion_status' && !COMPLETION.includes(val)) continue;
    if (k === 'cmi.success_status' && !SUCCESS.includes(val)) continue;
    if (/score\.(raw|min|max|scaled)$/.test(k) && val !== '' && !Number.isFinite(Number(val))) continue;
    out[k] = val;
  }
  return out;
}

/** Thời lượng SCORM: 1.2 "HHHH:MM:SS.SS"; 2004 ISO 8601 "PT1H2M3.5S". Trả về số giây, sai định dạng thì 0. */
export function parseDuration(s: string | undefined | null): number {
  if (!s) return 0;
  const a = /^(\d{1,4}):(\d{2}):(\d{2})(\.\d{1,2})?$/.exec(s);
  if (a) return Number(a[1]) * 3600 + Number(a[2]) * 60 + Number(a[3]) + Number(a[4] ?? 0);
  const b = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s);
  if (!b || s === 'P' || s.endsWith('T')) return 0;
  const [, y, mo, d, h, mi, se] = b.map((x) => Number(x ?? 0));
  return y * 31536000 + mo * 2592000 + d * 86400 + h * 3600 + mi * 60 + se;
}
export function formatDuration(v: Ver, sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (v === 'SCORM2004') return `PT${Math.floor(s / 3600)}H${Math.floor((s % 3600) / 60)}M${s % 60}S`;
  const p = (x: number, w = 2) => String(x).padStart(w, '0');
  return `${p(Math.floor(s / 3600), 4)}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

/** Trạng thái rút ra từ dữ liệu: hoàn thành, đạt hay chưa, điểm phần trăm. passPercent dùng khi gói chỉ báo điểm. */
export function deriveStatus(v: Ver, cmi: Record<string, string>, passPercent: number | null) {
  let completion: string | null = null, success: string | null = null, score: number | null = null;
  const num = (k: string) => (cmi[k] !== undefined && cmi[k] !== '' && Number.isFinite(Number(cmi[k])) ? Number(cmi[k]) : null);
  if (v === 'SCORM12') {
    const st = cmi['cmi.core.lesson_status'];
    if (st) completion = ['completed', 'passed', 'failed'].includes(st) ? 'completed' : st === 'not attempted' ? 'not attempted' : 'incomplete';
    if (st === 'passed' || st === 'failed') success = st;
    const raw = num('cmi.core.score.raw'), max = num('cmi.core.score.max'), min = num('cmi.core.score.min') ?? 0;
    if (raw !== null) score = max && max > min ? ((raw - min) / (max - min)) * 100 : raw;
  } else {
    const c = cmi['cmi.completion_status'], s = cmi['cmi.success_status'];
    if (c && c !== 'unknown') completion = c;
    if (s && s !== 'unknown') success = s;
    const scaled = num('cmi.score.scaled'), raw = num('cmi.score.raw'), max = num('cmi.score.max'), min = num('cmi.score.min') ?? 0;
    if (scaled !== null) score = scaled * 100;
    else if (raw !== null) score = max && max > min ? ((raw - min) / (max - min)) * 100 : raw;
  }
  if (score !== null) score = Math.max(0, Math.min(100, Math.round(score)));
  if (!success && score !== null && passPercent !== null && completion === 'completed') success = score >= passPercent ? 'passed' : 'failed';
  const done = success === 'passed' || (completion === 'completed' && success !== 'failed');
  return { completion, success, score, done };
}

/** Dữ liệu ban đầu cho một phiên: phần đã lưu cộng các phần tử chỉ đọc. */
export function initialValues(v: Ver, saved: Record<string, string>, p: { learnerId: string; learnerName: string; entry: 'ab-initio' | 'resume' | ''; totalSec: number; credit: boolean; mastery: number | null; review: boolean }) {
  const mode = p.review ? (v === 'SCORM12' ? 'browse' : 'review') : 'normal';
  const base: Record<string, string> = {};
  for (const [k, val] of Object.entries(saved)) if (!SESSION_ONLY.test(k)) base[k] = val;
  if (v === 'SCORM12') {
    return {
      ...base,
      'cmi.core.student_id': p.learnerId, 'cmi.core.student_name': p.learnerName, 'cmi.core.credit': p.credit ? 'credit' : 'no-credit',
      'cmi.core.entry': p.entry, 'cmi.core.total_time': formatDuration(v, p.totalSec), 'cmi.core.lesson_mode': mode,
      'cmi.core.lesson_status': base['cmi.core.lesson_status'] ?? 'not attempted', 'cmi.launch_data': '',
      'cmi.student_data.mastery_score': p.mastery === null ? '' : String(p.mastery),
    };
  }
  return {
    ...base,
    'cmi.learner_id': p.learnerId, 'cmi.learner_name': p.learnerName, 'cmi.credit': p.credit ? 'credit' : 'no-credit', 'cmi.mode': mode,
    'cmi.entry': p.entry, 'cmi.total_time': formatDuration(v, p.totalSec), 'cmi.launch_data': '', 'cmi.completion_threshold': '',
    'cmi.completion_status': base['cmi.completion_status'] ?? 'unknown', 'cmi.success_status': base['cmi.success_status'] ?? 'unknown',
    'cmi.scaled_passing_score': p.mastery === null ? '' : String(p.mastery / 100), 'cmi.time_limit_action': 'continue,no message', 'cmi.max_time_allowed': '',
  };
}

/** Chỉ giữ phần lưu lại giữa các lần học. */
export const persistent = (cmi: Record<string, string>) => Object.fromEntries(Object.entries(cmi).filter(([k]) => !SESSION_ONLY.test(k)));
