import { BadRequestException } from '@nestjs/common';

export const XAPI_VERSION = '1.0.3';
export const CMI5_SESSION_EXT = 'https://w3id.org/xapi/cmi5/context/extensions/sessionid';
export const CMI5_CATEGORY = 'https://w3id.org/xapi/cmi5/context/categories/cmi5';
export const CMI5_MOVEON = 'https://w3id.org/xapi/cmi5/context/categories/moveon';
export const V = {
  launched: 'http://adlnet.gov/expapi/verbs/launched', initialized: 'http://adlnet.gov/expapi/verbs/initialized', completed: 'http://adlnet.gov/expapi/verbs/completed',
  passed: 'http://adlnet.gov/expapi/verbs/passed', failed: 'http://adlnet.gov/expapi/verbs/failed', terminated: 'http://adlnet.gov/expapi/verbs/terminated',
  abandoned: 'https://w3id.org/xapi/adl/verbs/abandoned', waived: 'https://w3id.org/xapi/adl/verbs/waived', satisfied: 'https://w3id.org/xapi/adl/verbs/satisfied',
  voided: 'http://adlnet.gov/expapi/verbs/voided',
};
export const CMI5_VERBS = new Set([V.initialized, V.completed, V.passed, V.failed, V.terminated, V.abandoned, V.waived, V.satisfied, V.launched]);

export const isIri = (s: unknown) => typeof s === 'string' && /^[a-z][a-z0-9+.-]*:\S+$/i.test(s) && s.length < 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown) => typeof s === 'string' && UUID.test(s);

/** Khóa định danh người học (IFI) để so sánh và tìm kiếm. */
export function agentKey(a: any): string | null {
  if (!a || typeof a !== 'object') return null;
  const ifi = [a.mbox && `mbox:${String(a.mbox).toLowerCase()}`, a.mbox_sha1sum && `sha1:${a.mbox_sha1sum}`, a.openid && `openid:${a.openid}`,
    a.account?.homePage && a.account?.name && `acct:${a.account.homePage}|${a.account.name}`].filter(Boolean) as string[];
  return ifi.length === 1 ? ifi[0] : null;
}

/** Kiểm tra statement ở mức cần thiết (xAPI 1.0.3, mục 2.4); trả lỗi tiếng Việt kèm tên trường. */
export function validateStatement(s: any) {
  const bad = (m: string) => { throw new BadRequestException(`Statement không hợp lệ: ${m}`); };
  if (!s || typeof s !== 'object' || Array.isArray(s)) bad('cần một đối tượng JSON');
  if (s.id !== undefined && !isUuid(s.id)) bad('id phải là UUID');
  if (!agentKey(s.actor)) bad('actor cần đúng một định danh (mbox, mbox_sha1sum, openid hoặc account)');
  if (!isIri(s.verb?.id)) bad('verb.id phải là IRI');
  const ot = s.object?.objectType ?? 'Activity';
  if (ot === 'Activity' && !isIri(s.object?.id)) bad('object.id phải là IRI');
  if (ot === 'StatementRef' && !isUuid(s.object?.id)) bad('object.id của StatementRef phải là UUID');
  if (!['Activity', 'Agent', 'Group', 'StatementRef', 'SubStatement'].includes(ot)) bad('object.objectType không hợp lệ');
  const sc = s.result?.score;
  if (sc?.scaled !== undefined && (typeof sc.scaled !== 'number' || sc.scaled < -1 || sc.scaled > 1)) bad('result.score.scaled phải từ -1 đến 1');
  if (s.context?.registration !== undefined && !isUuid(s.context.registration)) bad('context.registration phải là UUID');
  if (s.verb.id === V.voided && ot !== 'StatementRef') bad('statement hủy (voided) phải trỏ tới StatementRef');
  if (JSON.stringify(s).length > 200_000) bad('quá lớn');
}

/** Thời lượng ISO 8601 (PT1H2M3S) ra giây. */
export function isoSeconds(d: unknown): number {
  const m = typeof d === 'string' ? /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(d) : null;
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : 0;
}

/** Điều kiện qua bài của AU (cmi5 moveOn). */
export function moveOnMet(moveOn: string | null | undefined, completion: string | null, success: string | null) {
  switch (moveOn ?? 'CompletedOrPassed') {
    case 'NotApplicable': return true;
    case 'Completed': return completion === 'completed';
    case 'Passed': return success === 'passed';
    case 'CompletedAndPassed': return completion === 'completed' && success === 'passed';
    default: return completion === 'completed' || success === 'passed';
  }
}
