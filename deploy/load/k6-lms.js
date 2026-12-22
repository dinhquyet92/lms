// Thử tải LMS bằng k6 (https://k6.io). Cách chạy và cách đọc kết quả: deploy/load/README.md
//
// Ba nhóm người dùng chạy cùng lúc:
//   - xem: khách vào danh mục, lọc, mở trang khóa học (đường đi đông nhất)
//   - hoc: học viên đã đăng nhập mở "Khóa học của tôi", mở bài và gửi nhịp tiến độ 15 giây/lần như trình phát thật
//   - suckhoe: gọi /health/ready để thấy độ trễ cơ sở dữ liệu, Valkey khi đang có tải
//
// Biến môi trường:
//   BASE_URL     địa chỉ API (mặc định http://127.0.0.1:4000). Qua Nginx thì dùng https://<tên miền>/api
//   ACCOUNTS     danh sách "email:mật_khẩu" cách nhau dấu phẩy cho nhóm hoc (mặc định tài khoản mẫu hocvien@demo.vn)
//   VIEW_VUS     số khách xem đồng thời ở đỉnh (mặc định 50)
//   LEARN_VUS    số học viên đồng thời (mặc định 3 cho mỗi tài khoản trong ACCOUNTS). Mỗi tài khoản chỉ giữ
//                tối đa MAX_SESSIONS phiên (mặc định 3) và 30 nhịp/phút, nên muốn tăng thì thêm tài khoản
//   DURATION     thời gian giữ đỉnh (mặc định 3m)
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const VIEW_VUS = Number(__ENV.VIEW_VUS || 50);
const HOLD = __ENV.DURATION || '3m';
const ACCOUNTS = (__ENV.ACCOUNTS || 'hocvien@demo.vn:Demo@1234').split(',').map((s) => {
  const i = s.indexOf(':');
  return { email: s.slice(0, i), password: s.slice(i + 1) };
});
const LEARN_VUS = Number(__ENV.LEARN_VUS || 3 * ACCOUNTS.length);
const JSON_HDR = { 'content-type': 'application/json', 'x-lms-csrf': '1' };
const limited = new Counter('lms_bi_gioi_han_429');

// 429 là chặn tần suất có chủ đích, không tính là lỗi máy chủ; đếm riêng ở lms_bi_gioi_han_429
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 429));

export const options = {
  scenarios: {
    xem: {
      executor: 'ramping-vus', exec: 'xem', startVUs: 0,
      stages: [{ duration: '30s', target: VIEW_VUS }, { duration: HOLD, target: VIEW_VUS }, { duration: '20s', target: 0 }],
    },
    hoc: {
      executor: 'ramping-vus', exec: 'hoc', startVUs: 0,
      stages: [{ duration: '30s', target: LEARN_VUS }, { duration: HOLD, target: LEARN_VUS }, { duration: '20s', target: 0 }],
    },
    suckhoe: { executor: 'constant-arrival-rate', exec: 'suckhoe', rate: 1, timeUnit: '5s', duration: '4m', preAllocatedVUs: 1 },
  },
  thresholds: {
    // Mục tiêu ở KE-HOACH.md mục 14: trang danh mục và trang khóa học dưới 300 ms ở phân vị 95
    'http_req_duration{nhom:xem}': ['p(95)<300'],
    'http_req_duration{nhom:hoc}': ['p(95)<500'],
    'http_req_duration{nhom:nhip}': ['p(95)<150'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

function count429(res) { if (res.status === 429) limited.add(1); return res; }

export function xem() {
  const tags = { nhom: 'xem' };
  group('danh mục', () => {
    const r = count429(http.get(`${BASE}/courses`, { tags }));
    check(r, { 'danh mục trả 200': (x) => x.status === 200 || x.status === 429 });
    count429(http.get(`${BASE}/courses-facets`, { tags }));
    const list = r.status === 200 ? r.json() : [];
    sleep(1 + Math.random() * 2);
    if (Array.isArray(list) && list.length) {
      const c = list[Math.floor(Math.random() * list.length)];
      const d = count429(http.get(`${BASE}/courses/${c.slug}`, { tags }));
      check(d, { 'trang khóa học trả 200': (x) => x.status === 200 || x.status === 429 });
    }
  });
  sleep(2 + Math.random() * 3);
}

// Mỗi VU đăng nhập một lần rồi giữ cookie phiên, giống người thật mở trang và học
const state = {};
export function hoc() {
  const tags = { nhom: 'hoc' };
  if (!state.lesson) {
    const acc = ACCOUNTS[(__VU - 1) % ACCOUNTS.length];
    const login = http.post(`${BASE}/auth/login`, JSON.stringify(acc), { headers: JSON_HDR, tags });
    if (!check(login, { 'đăng nhập được': (x) => x.status === 200 || x.status === 201 })) { sleep(10); return; }
    const mine = http.get(`${BASE}/me/courses`, { tags }).json();
    const course = Array.isArray(mine) && mine.find((c) => c.slug);
    if (!course) { sleep(10); return; }
    const outline = http.get(`${BASE}/learn/${course.slug}`, { tags }).json();
    const lessons = (outline.sections || []).flatMap((s) => s.lessons || []).filter((l) => !l.locked);
    const video = lessons.find((l) => l.kind === 'VIDEO') || lessons[0];
    if (!video) { sleep(10); return; }
    state.slug = course.slug; state.lesson = video.id; state.pos = 0;
  }
  const r = count429(http.get(`${BASE}/learn/${state.slug}/lessons/${state.lesson}`, { tags }));
  // Phiên bị đẩy ra (quá số phiên cho phép một tài khoản): đăng nhập lại ở vòng sau
  if (r.status === 401) { state.lesson = null; sleep(5); return; }
  check(r, { 'mở bài được': (x) => x.status === 200 || x.status === 429 });
  for (let i = 0; i < 4; i++) {
    sleep(15);
    state.pos += 15;
    const hb = count429(http.post(`${BASE}/learn/${state.slug}/lessons/${state.lesson}/heartbeat`,
      JSON.stringify({ positionSec: state.pos % 3600 }), { headers: JSON_HDR, tags: { nhom: 'nhip' } }));
    check(hb, { 'nhịp tiến độ ghi được': (x) => x.status === 200 || x.status === 201 || x.status === 429 });
  }
  count429(http.get(`${BASE}/me/courses`, { tags }));
}

export function suckhoe() {
  const r = http.get(`${BASE}/health/ready`, { tags: { nhom: 'suckhoe' } });
  check(r, { 'máy chủ báo sẵn sàng': (x) => x.status === 200 });
}
