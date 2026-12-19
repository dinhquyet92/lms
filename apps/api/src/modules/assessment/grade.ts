import type { VQuestion } from '../catalog/version.js';

export type Answers = Record<string, string[]>;

/** Chấm: mỗi câu đúng khi chọn đúng và đủ các đáp án (không chấm điểm từng phần). */
export function grade(questions: VQuestion[], answers: Answers, passPercent: number) {
  const perQuestion = questions.map((q) => {
    const a = [...new Set(answers[q.id] ?? [])].sort();
    const c = [...q.correct].sort();
    return { id: q.id, correct: a.length === c.length && a.every((x, i) => x === c[i]) };
  });
  const right = perQuestion.filter((x) => x.correct).length;
  const scorePercent = questions.length ? Math.round((right / questions.length) * 100) : 0;
  return { perQuestion, right, total: questions.length, scorePercent, passed: scorePercent >= passPercent };
}

/** Câu hỏi gửi cho người làm bài: không có đáp án đúng, không có giải thích. */
export const stripAnswers = (qs: VQuestion[]) => qs.map(({ id, kind, text, options }) => ({ id, kind, text, options }));
