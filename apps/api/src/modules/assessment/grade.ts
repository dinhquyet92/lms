import type { VQuestion } from '../catalog/version.js';
import { renderInline } from '../content/markdown.js';

/**
 * Chấm bài kiểm tra ở máy chủ, theo từng loại câu.
 * Câu trả lời của mọi loại đều là một mảng chuỗi:
 * - SINGLE, MULTIPLE, TRUE_FALSE: id các lựa chọn đã chọn
 * - FILL_BLANK, SHORT_ANSWER: [chữ người học gõ]
 * - MATCHING: ["idVếTrái:idVếPhải", ...]
 * - ORDERING: id các mục theo thứ tự người học xếp
 */
export type Answers = Record<string, string[]>;
export interface ItemScore { earned: number; max: number; pending?: boolean }

export const KINDS = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'FILL_BLANK', 'MATCHING', 'ORDERING', 'SHORT_ANSWER'] as const;
export const TRUE_FALSE_OPTIONS = [{ id: 'true', text: 'Đúng' }, { id: 'false', text: 'Sai' }];

const round2 = (n: number) => Math.round(n * 100) / 100;
const stripAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const norm = (s: string, accents: boolean) => { const x = s.trim().replace(/\s+/g, ' ').toLowerCase(); return accents ? stripAccents(x) : x; };
const pts = (q: VQuestion) => (q.points && q.points > 0 ? q.points : 1);

/** Chấm một câu. partial: cho điểm từng phần với câu nhiều đáp án, ghép đôi, sắp xếp. */
export function gradeItem(q: VQuestion, answer: string[] | undefined, partial: boolean): ItemScore {
  const max = pts(q);
  const raw = (answer ?? []).filter((x) => typeof x === 'string');
  const a = q.kind === 'ORDERING' ? raw : [...new Set(raw)];
  switch (q.kind) {
    case 'SINGLE': case 'TRUE_FALSE':
      return { earned: a.length === 1 && a[0] === q.correct[0] ? max : 0, max };
    case 'MULTIPLE': {
      const chosen = new Set(a), right = new Set(q.correct);
      const hits = [...chosen].filter((x) => right.has(x)).length, wrong = chosen.size - hits;
      if (hits === right.size && wrong === 0) return { earned: max, max };
      return { earned: partial ? round2(Math.max(0, (hits - wrong) / right.size) * max) : 0, max };
    }
    case 'FILL_BLANK': {
      const accents = !!q.data?.ignoreAccents;
      const given = norm(a[0] ?? '', accents);
      return { earned: given && q.correct.some((c) => norm(c, accents) === given) ? max : 0, max };
    }
    case 'MATCHING': {
      const lefts: { id: string }[] = q.data?.lefts ?? [];
      const map = new Map(a.map((x) => x.split(':') as [string, string]));
      const ok = lefts.filter((l) => map.get(l.id) === l.id).length;
      if (ok === lefts.length && lefts.length) return { earned: max, max };
      return { earned: partial && lefts.length ? round2((ok / lefts.length) * max) : 0, max };
    }
    case 'ORDERING': {
      const ok = q.correct.filter((id, i) => a[i] === id).length;
      if (ok === q.correct.length && a.length === q.correct.length) return { earned: max, max };
      return { earned: partial ? round2((ok / q.correct.length) * max) : 0, max };
    }
    case 'SHORT_ANSWER':
      return { earned: 0, max, pending: true };
    default:
      return { earned: 0, max };
  }
}

/** Chấm cả bài. Còn câu tự luận chưa chấm thì chưa có điểm và kết quả. */
export function gradeAttempt(items: VQuestion[], answers: Answers, passPercent: number, partial = false, manual: Record<string, number> = {}) {
  const itemScores: Record<string, ItemScore> = {};
  for (const q of items) {
    const s = gradeItem(q, answers[q.id], partial);
    if (s.pending && manual[q.id] !== undefined) itemScores[q.id] = { earned: round2(Math.min(s.max, Math.max(0, manual[q.id]))), max: s.max };
    else itemScores[q.id] = s;
  }
  const vals = Object.values(itemScores);
  const earned = round2(vals.reduce((x, s) => x + s.earned, 0));
  const max = round2(vals.reduce((x, s) => x + s.max, 0));
  const pending = vals.some((s) => s.pending);
  const scorePercent = pending ? null : max ? Math.round((earned / max) * 100) : 0;
  return { itemScores, earned, max, pending, scorePercent, passed: scorePercent === null ? null : scorePercent >= passPercent };
}

/** Tương thích với cách gọi cũ (câu một đáp án và nhiều đáp án, không điểm từng phần). */
export function grade(questions: VQuestion[], answers: Answers, passPercent: number) {
  const g = gradeAttempt(questions, answers, passPercent, false);
  const perQuestion = questions.map((q) => ({ id: q.id, correct: g.itemScores[q.id].earned === g.itemScores[q.id].max }));
  const right = perQuestion.filter((x) => x.correct).length;
  return { perQuestion, right, total: questions.length, scorePercent: g.scorePercent ?? 0, passed: !!g.passed };
}

/** Thêm `html` (công thức đã dựng) vào một mục có `text`, chỉ khi văn bản có công thức. */
const withHtml = <T extends { text: string }>(x: T) => { const html = renderInline(x.text); return html ? { ...x, html } : x; };

/** Câu hỏi gửi cho người làm bài: không có đáp án đúng, không có giải thích, không có bài mẫu. */
export const stripAnswers = (qs: VQuestion[]) => qs.map((q) => {
  const textHtml = renderInline(q.text);
  return {
    id: q.id, kind: q.kind, text: q.text, ...(textHtml ? { textHtml } : {}), points: pts(q),
    options: q.kind === 'FILL_BLANK' || q.kind === 'SHORT_ANSWER' ? [] : q.options.map(withHtml),
    ...(q.kind === 'MATCHING' ? { lefts: (q.data?.lefts ?? []).map(withHtml) } : {}),
  };
});

/** Kiểm tra và chuẩn hóa một câu hỏi do giảng viên gửi lên. Trả về thông báo lỗi hoặc câu đã chuẩn hóa. */
export function normalizeQuestion(q: any): { error: string } | { q: Omit<VQuestion, 'id'> & { id?: string } } {
  const kind = q?.kind;
  if (!KINDS.includes(kind)) return { error: 'loại câu không hợp lệ' };
  const text = String(q.text ?? '').trim();
  if (!text) return { error: 'thiếu nội dung câu hỏi' };
  const points = q.points === undefined ? 1 : Number(q.points);
  if (!(points > 0 && points <= 100)) return { error: 'điểm của câu phải từ 0,01 đến 100' };
  const opts = (Array.isArray(q.options) ? q.options : []).map((o: any) => ({ id: String(o?.id ?? '').slice(0, 40), text: String(o?.text ?? '').trim().slice(0, 500) })).filter((o: any) => o.id && o.text);
  if (new Set(opts.map((o: any) => o.id)).size !== opts.length) return { error: 'mã lựa chọn bị trùng' };
  const ids = new Set(opts.map((o: any) => o.id));
  const correct: string[] = (Array.isArray(q.correct) ? q.correct : []).map((c: any) => String(c));
  const base = {
    ...(q.id ? { id: String(q.id) } : {}), kind, text: text.slice(0, 4000), explanation: String(q.explanation ?? '').slice(0, 2000), points,
    tags: (Array.isArray(q.tags) ? q.tags : []).map((t: any) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10),
    difficulty: [1, 2, 3].includes(Number(q.difficulty)) ? Number(q.difficulty) : 2,
  };
  switch (kind) {
    case 'SINGLE': case 'MULTIPLE':
      if (opts.length < 2 || opts.length > 10) return { error: 'cần từ 2 đến 10 lựa chọn' };
      if (!correct.length || correct.some((c) => !ids.has(c))) return { error: 'đáp án không nằm trong các lựa chọn' };
      if (kind === 'SINGLE' && correct.length !== 1) return { error: 'câu một đáp án phải có đúng một đáp án' };
      return { q: { ...base, options: opts, correct: [...new Set(correct)], data: {} } };
    case 'TRUE_FALSE':
      if (correct.length !== 1 || !['true', 'false'].includes(correct[0])) return { error: 'câu đúng sai cần chọn Đúng hoặc Sai' };
      return { q: { ...base, options: TRUE_FALSE_OPTIONS, correct, data: {} } };
    case 'FILL_BLANK': {
      const acc = correct.map((c) => c.trim().slice(0, 200)).filter(Boolean);
      if (!acc.length) return { error: 'câu điền khuyết cần ít nhất một đáp án chấp nhận' };
      return { q: { ...base, options: [], correct: acc.slice(0, 20), data: { ignoreAccents: !!q.data?.ignoreAccents } } };
    }
    case 'MATCHING': {
      const lefts = (Array.isArray(q.data?.lefts) ? q.data.lefts : []).map((o: any) => ({ id: String(o?.id ?? ''), text: String(o?.text ?? '').trim().slice(0, 500) })).filter((o: any) => o.id && o.text);
      if (lefts.length < 2 || lefts.length > 10) return { error: 'câu ghép đôi cần từ 2 đến 10 cặp' };
      if (lefts.length !== opts.length || lefts.some((l: any) => !ids.has(l.id))) return { error: 'mỗi vế trái cần đúng một vế phải cùng mã' };
      return { q: { ...base, options: opts, correct: [], data: { lefts } } };
    }
    case 'ORDERING': {
      if (opts.length < 2 || opts.length > 10) return { error: 'câu sắp xếp cần từ 2 đến 10 mục' };
      const order = correct.length ? correct : opts.map((o: any) => o.id);
      if (order.length !== opts.length || new Set(order).size !== order.length || order.some((c: string) => !ids.has(c))) return { error: 'thứ tự đúng phải gồm đủ các mục' };
      return { q: { ...base, options: opts, correct: order, data: {} } };
    }
    case 'SHORT_ANSWER':
      return { q: { ...base, options: [], correct: [], data: { sampleAnswer: String(q.data?.sampleAnswer ?? '').slice(0, 4000) } } };
  }
  return { error: 'loại câu không hợp lệ' };
}

export interface DrawRule { tag?: string; difficulty?: number; count: number }

/** Xáo trộn (Fisher-Yates) bằng hàm ngẫu nhiên truyền vào. */
export function shuffle<T>(arr: T[], rnd: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Số câu trong ngân hàng khớp từng quy tắc rút (để báo khi xuất bản). */
export function drawShortfall(bank: VQuestion[], rules: DrawRule[]) {
  const used = new Set<string>();
  const out: string[] = [];
  for (const r of rules) {
    const pool = bank.filter((q) => !used.has(q.id) && (!r.tag || q.tags?.includes(r.tag)) && (!r.difficulty || q.difficulty === r.difficulty));
    pool.slice(0, r.count).forEach((q) => used.add(q.id));
    if (pool.length < r.count) out.push(`cần ${r.count} câu${r.tag ? ` nhãn "${r.tag}"` : ''}${r.difficulty ? ` độ khó ${r.difficulty}` : ''}, ngân hàng chỉ có ${pool.length}`);
  }
  return out;
}

/**
 * Tạo đề cho một lượt làm: các câu cố định + câu rút ngẫu nhiên từ ngân hàng theo quy tắc,
 * trộn thứ tự câu và lựa chọn nếu bật. Mục sắp xếp và vế phải ghép đôi luôn được trộn.
 * Kết quả là bản chụp lưu vào lượt làm, nên tải lại trang vẫn giữ nguyên đề.
 */
export function composeAttempt(quiz: { questions: VQuestion[]; drawRules?: DrawRule[]; shuffleQuestions?: boolean; shuffleOptions?: boolean }, bank: VQuestion[], rnd: () => number = Math.random) {
  let items = [...quiz.questions];
  const used = new Set(items.map((q) => q.id));
  for (const r of quiz.drawRules ?? []) {
    const pool = bank.filter((q) => !used.has(q.id) && (!r.tag || q.tags?.includes(r.tag)) && (!r.difficulty || q.difficulty === r.difficulty));
    for (const q of shuffle(pool, rnd).slice(0, r.count)) { items.push(q); used.add(q.id); }
  }
  if (quiz.shuffleQuestions) items = shuffle(items, rnd);
  return items.map((q) => {
    if (q.kind === 'MATCHING') return { ...q, options: shuffle(q.options, rnd) };
    if (q.kind === 'ORDERING') {
      let o = shuffle(q.options, rnd);
      for (let i = 0; i < 5 && o.every((x, k) => x.id === q.correct[k]); i++) o = shuffle(q.options, rnd);
      return { ...q, options: o };
    }
    if ((q.kind === 'SINGLE' || q.kind === 'MULTIPLE') && quiz.shuffleOptions) return { ...q, options: shuffle(q.options, rnd) };
    return q;
  });
}
