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
