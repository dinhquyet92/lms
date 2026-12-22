import { newId } from './ids.js';

/**
 * Nhật ký học tập theo mô hình xAPI. Ghi bằng giao dịch đang chạy (cùng lúc với thay đổi tiến độ)
 * để nhật ký và dữ liệu không lệch nhau. Từ vựng động từ theo ADL.
 */
export type Verb = 'launched' | 'completed' | 'attempted' | 'passed' | 'failed' | 'experienced';
export const VERBS: Record<Verb, { id: string; vi: string }> = {
  launched: { id: 'http://adlnet.gov/expapi/verbs/launched', vi: 'đã mở' },
  completed: { id: 'http://adlnet.gov/expapi/verbs/completed', vi: 'đã hoàn thành' },
  attempted: { id: 'http://adlnet.gov/expapi/verbs/attempted', vi: 'đã bắt đầu làm' },
  passed: { id: 'http://adlnet.gov/expapi/verbs/passed', vi: 'đã đạt' },
  failed: { id: 'http://adlnet.gov/expapi/verbs/failed', vi: 'chưa đạt' },
  /** Mở tài liệu thư viện số gắn trong bài */
  experienced: { id: 'http://adlnet.gov/expapi/verbs/experienced', vi: 'đã xem tài liệu' },
};
const ACTIVITY_TYPE = { course: 'http://adlnet.gov/expapi/activities/course', lesson: 'http://adlnet.gov/expapi/activities/lesson', assessment: 'http://adlnet.gov/expapi/activities/assessment', document: 'http://id.tincanapi.com/activitytype/document' };

export interface EventInput {
  userId: string; verb: Verb; objectType: 'course' | 'lesson' | 'document'; objectId: string; objectName: string; courseId: string; versionId?: string | null; result?: any;
}

export function recordEvent(tx: any, e: EventInput) {
  return tx.learningEvent.create({ data: { id: newId(), ...e, versionId: e.versionId ?? null, result: e.result ?? undefined } });
}

const origin = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');

/**
 * Chuyển một sự kiện thành statement xAPI 1.0.3. Người học định danh bằng tài khoản (mã người dùng),
 * không dùng email, để statement đẩy sang LRS không lộ địa chỉ email.
 */
export function toStatement(ev: any, actorName: string | null, isQuiz = false) {
  const o = origin();
  const objType = ev.objectType === 'lesson' ? (isQuiz ? 'assessment' : 'lesson') : ev.objectType === 'document' ? 'document' : 'course';
  return {
    id: ev.id,
    actor: { objectType: 'Agent', ...(actorName ? { name: actorName } : {}), account: { homePage: o, name: ev.userId } },
    verb: { id: VERBS[ev.verb as Verb]?.id ?? ev.verb, display: { 'vi-VN': VERBS[ev.verb as Verb]?.vi ?? ev.verb } },
    object: {
      objectType: 'Activity', id: `${o}/xapi/activities/${ev.objectType}/${ev.objectId}`,
      definition: { name: { 'vi-VN': ev.objectName }, type: ACTIVITY_TYPE[objType as keyof typeof ACTIVITY_TYPE] },
    },
    ...(ev.result ? { result: ev.result } : {}),
    context: {
      platform: 'Học Viện LMS', language: 'vi-VN',
      ...(ev.objectType !== 'course' ? { contextActivities: { parent: [{ objectType: 'Activity', id: `${o}/xapi/activities/course/${ev.courseId}` }] } } : {}),
      ...(ev.versionId ? { extensions: { [`${o}/xapi/extensions/course-version`]: ev.versionId } } : {}),
    },
    timestamp: ev.createdAt, stored: ev.createdAt, version: '1.0.3',
  };
}
