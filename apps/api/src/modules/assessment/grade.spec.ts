import { grade, stripAnswers } from './grade.js';

const qs: any[] = [
  { id: 'q1', kind: 'SINGLE', text: 'A?', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], correct: ['b'], explanation: 'x' },
  { id: 'q2', kind: 'MULTIPLE', text: 'B?', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }, { id: 'c', text: '3' }], correct: ['a', 'c'], explanation: '' },
];

describe('Chấm bài kiểm tra', () => {
  it('đúng hết thì 100% và đạt', () => {
    expect(grade(qs, { q1: ['b'], q2: ['c', 'a'] }, 70)).toMatchObject({ scorePercent: 100, passed: true, right: 2 });
  });
  it('câu nhiều đáp án chọn thiếu là sai', () => {
    expect(grade(qs, { q1: ['b'], q2: ['a'] }, 70)).toMatchObject({ scorePercent: 50, passed: false });
  });
  it('chọn trùng không làm sai lệch', () => {
    expect(grade(qs, { q1: ['b', 'b'], q2: ['a', 'c'] }, 100).passed).toBe(true);
  });
  it('không lộ đáp án khi gửi cho người học', () => {
    const s = stripAnswers(qs);
    expect(JSON.stringify(s)).not.toContain('correct');
    expect(JSON.stringify(s)).not.toContain('explanation');
  });
});

import { composeAttempt, gradeAttempt, gradeItem, normalizeQuestion } from './grade.js';
import { importExcel, exportExcel, exportQti, importQti } from './bankio.js';

const mk = (o: any) => ({ explanation: '', options: [], correct: [], data: {}, points: 1, ...o });
describe('Các loại câu mới', () => {
  it('đúng sai, điền khuyết (bỏ dấu, chữ hoa)', () => {
    expect(gradeItem(mk({ kind: 'TRUE_FALSE', correct: ['false'] }), ['false'], false).earned).toBe(1);
    const fb = mk({ kind: 'FILL_BLANK', correct: ['Hà Nội', 'Ha Noi'], data: { ignoreAccents: true } });
    expect(gradeItem(fb, ['  hà   nội '], false).earned).toBe(1);
    expect(gradeItem(fb, ['HA NOI'], false).earned).toBe(1);
    expect(gradeItem(fb, ['Huế'], false).earned).toBe(0);
  });
  it('ghép đôi và sắp xếp, có điểm từng phần khi bật', () => {
    const m = mk({ kind: 'MATCHING', points: 4, options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], data: { lefts: [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }] } });
    expect(gradeItem(m, ['a:a', 'b:b'], false).earned).toBe(4);
    expect(gradeItem(m, ['a:a', 'b:a'], false).earned).toBe(0);
    expect(gradeItem(m, ['a:a', 'b:a'], true).earned).toBe(2);
    const o = mk({ kind: 'ORDERING', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }, { id: 'c', text: '3' }, { id: 'd', text: '4' }], correct: ['a', 'b', 'c', 'd'] });
    expect(gradeItem(o, ['a', 'b', 'c', 'd'], false).earned).toBe(1);
    expect(gradeItem(o, ['a', 'b', 'd', 'c'], true).earned).toBe(0.5);
  });
  it('nhiều đáp án điểm từng phần trừ lựa chọn sai', () => {
    const q = mk({ kind: 'MULTIPLE', points: 2, correct: ['a', 'b'], options: [{ id: 'a', text: '' }, { id: 'b', text: '' }, { id: 'c', text: '' }] });
    expect(gradeItem(q, ['a'], true).earned).toBe(1);
    expect(gradeItem(q, ['a', 'c'], true).earned).toBe(0);
  });
  it('tự luận chờ chấm tay; có điểm tay thì ra kết quả', () => {
    const qs = [mk({ id: 'q1', kind: 'SINGLE', correct: ['a'], options: [{ id: 'a', text: '' }, { id: 'b', text: '' }] }), mk({ id: 'q2', kind: 'SHORT_ANSWER', points: 3 })];
    const g = gradeAttempt(qs as any, { q1: ['a'], q2: ['bài viết'] }, 50);
    expect(g.pending).toBe(true); expect(g.scorePercent).toBeNull();
    const g2 = gradeAttempt(qs as any, { q1: ['a'], q2: ['bài viết'] }, 50, false, { q2: 1 });
    expect(g2.scorePercent).toBe(50); expect(g2.passed).toBe(true);
  });
  it('rút đề từ ngân hàng theo nhãn và độ khó, trộn mục sắp xếp', () => {
    const bank = Array.from({ length: 10 }, (_, i) => mk({ id: `b${i}`, kind: 'SINGLE', tags: [i < 5 ? 'git' : 'sql'], difficulty: i % 2 ? 3 : 1, correct: ['a'], options: [{ id: 'a', text: '' }, { id: 'b', text: '' }] }));
    const items = composeAttempt({ questions: [], drawRules: [{ tag: 'git', count: 2 }, { tag: 'sql', difficulty: 3, count: 2 }] }, bank as any);
    expect(items).toHaveLength(4);
    expect(new Set(items.map((q) => q.id)).size).toBe(4);
    expect(items.slice(2).every((q) => q.tags!.includes('sql') && q.difficulty === 3)).toBe(true);
    const ord = mk({ id: 'o', kind: 'ORDERING', options: [{ id: 'a', text: '' }, { id: 'b', text: '' }, { id: 'c', text: '' }], correct: ['a', 'b', 'c'] });
    const [o] = composeAttempt({ questions: [ord] as any }, []);
    expect(o.options.map((x) => x.id)).not.toEqual(['a', 'b', 'c']);
  });
  it('kiểm tra câu không hợp lệ', () => {
    expect('error' in normalizeQuestion({ kind: 'SINGLE', text: 'x', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], correct: ['a', 'b'] })).toBe(true);
    expect('error' in normalizeQuestion({ kind: 'MATCHING', text: 'x', options: [{ id: 'a', text: '1' }], data: { lefts: [{ id: 'a', text: 'x' }] } })).toBe(true);
    expect('q' in normalizeQuestion({ kind: 'TRUE_FALSE', text: 'x', correct: ['true'] })).toBe(true);
  });
});

describe('Nhập, xuất ngân hàng câu hỏi', () => {
  const qs: any[] = [
    { id: '1', kind: 'SINGLE', text: 'Lệnh nào tạo commit?', options: [{ id: 'x1', text: 'git commit' }, { id: 'x2', text: 'git push' }], correct: ['x1'], explanation: 'commit lưu thay đổi', tags: ['git'], difficulty: 1, points: 2, data: {} },
    { id: '2', kind: 'MULTIPLE', text: 'Chọn lệnh Git', options: [{ id: 'a', text: 'add' }, { id: 'b', text: 'select' }, { id: 'c', text: 'push' }], correct: ['a', 'c'], explanation: '', tags: [], difficulty: 2, points: 1, data: {} },
    { id: '3', kind: 'TRUE_FALSE', text: 'Git là hệ quản lý phiên bản', options: [], correct: ['true'], explanation: '', data: {} },
    { id: '4', kind: 'FILL_BLANK', text: 'git ___ tạo kho mới', options: [], correct: ['init'], explanation: '', data: {} },
    { id: '5', kind: 'MATCHING', text: 'Ghép lệnh', options: [{ id: 'p', text: 'tạo kho' }, { id: 'q', text: 'gửi lên' }], correct: [], explanation: '', data: { lefts: [{ id: 'p', text: 'init' }, { id: 'q', text: 'push' }] } },
    { id: '6', kind: 'ORDERING', text: 'Sắp xếp', options: [{ id: 'a', text: 'add' }, { id: 'b', text: 'commit' }, { id: 'c', text: 'push' }], correct: ['a', 'b', 'c'], explanation: '', data: {} },
    { id: '7', kind: 'SHORT_ANSWER', text: 'Giải thích branch', options: [], correct: [], explanation: '', data: { sampleAnswer: 'nhánh' } },
  ];
  it('QTI 3.0: xuất rồi nhập lại đủ 7 loại câu, giữ đáp án', async () => {
    const zip = await exportQti(qs, 'Git');
    const r = await importQti(zip, 'goi.zip');
    expect(r.skipped).toEqual([]);
    expect(r.questions.map((q) => q.kind)).toEqual(['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'FILL_BLANK', 'MATCHING', 'ORDERING', 'SHORT_ANSWER']);
    const s = r.questions[0];
    expect(s.options.find((o) => o.id === s.correct[0])?.text).toBe('git commit');
    expect(s.points).toBe(2); expect(s.tags).toEqual(['git']); expect(s.explanation).toBe('commit lưu thay đổi');
    const m = r.questions[4];
    expect(gradeItem(m as any, m.data.lefts.map((l: any) => `${l.id}:${l.id}`), false).earned).toBe(1);
    expect(m.data.lefts[0].text).toBe('init'); expect(m.options.find((o) => o.id === m.data.lefts[0].id)?.text).toBe('tạo kho');
    const o = r.questions[5];
    expect(o.correct.map((id) => o.options.find((x) => x.id === id)?.text)).toEqual(['add', 'commit', 'push']);
  });
  it('QTI 2.1: đọc câu một đáp án', async () => {
    const xml = `<?xml version="1.0"?><assessmentItem xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="i1" title="Thủ đô"><responseDeclaration identifier="RESPONSE" cardinality="single" baseType="identifier"><correctResponse><value>B</value></correctResponse></responseDeclaration><itemBody><choiceInteraction responseIdentifier="RESPONSE" maxChoices="1"><prompt>Thủ đô Việt Nam?</prompt><simpleChoice identifier="A">Huế</simpleChoice><simpleChoice identifier="B">Hà Nội</simpleChoice></choiceInteraction></itemBody></assessmentItem>`;
    const r = await importQti(Buffer.from(xml), 'cau.xml');
    expect(r.questions).toHaveLength(1);
    const q = r.questions[0];
    expect(q.text).toBe('Thủ đô Việt Nam?');
    expect(q.options.find((x) => x.id === q.correct[0])?.text).toBe('Hà Nội');
  });
  it('Excel: mẫu nhập được, xuất rồi nhập lại giữ đáp án', async () => {
    const t = await importExcel(await exportExcel([], true));
    expect(t.questions).toHaveLength(2);
    const r = await importExcel(await exportExcel(qs));
    expect(r.skipped).toEqual([]);
    expect(r.questions.map((q) => q.kind)).toEqual(qs.map((q) => q.kind));
    expect(r.questions[1].correct.map((id) => r.questions[1].options.find((o) => o.id === id)?.text)).toEqual(['add', 'push']);
    expect(r.questions[3].correct).toEqual(['init']);
  });
});
