import type { NextFunction, Request, Response } from 'express';
import { monitorEventLoopDelay } from 'node:perf_hooks';

/**
 * Số đo theo định dạng văn bản của Prometheus, tự viết để không thêm thư viện.
 * Nhãn route lấy theo mẫu đường dẫn của NestJS (/learn/:slug/...), không theo đường dẫn thật, để số chuỗi không phình.
 */
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const reqCount = new Map<string, number>();
const durCount = new Map<string, { buckets: number[]; sum: number; count: number }>();
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
const labels = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${k}="${esc(v)}"`).join(',')}}`;

/** Gộp đường dẫn chưa khớp route nào (404, tệp tĩnh) thành một nhãn để kẻ dò đường dẫn không tạo vô số chuỗi số đo. */
function routeOf(req: Request) {
  const r = (req as any).route?.path as string | undefined;
  if (r) return `${req.baseUrl ?? ''}${r}`;
  return 'unmatched';
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/metrics') return next();
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const sec = Number(process.hrtime.bigint() - t0) / 1e9;
    const route = routeOf(req);
    const k = labels({ method: req.method, route, status: String(res.statusCode) });
    reqCount.set(k, (reqCount.get(k) ?? 0) + 1);
    const dk = labels({ method: req.method, route });
    const d = durCount.get(dk) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
    BUCKETS.forEach((b, i) => { if (sec <= b) d.buckets[i]++; });
    d.sum += sec; d.count++;
    durCount.set(dk, d);
  });
  next();
}

export type Gauge = { name: string; help: string; value: number; labels?: Record<string, string> };

export function renderMetrics(gauges: Gauge[]): string {
  const out: string[] = [];
  out.push('# HELP lms_http_requests_total Số yêu cầu HTTP theo route và mã trạng thái', '# TYPE lms_http_requests_total counter');
  for (const [k, v] of reqCount) out.push(`lms_http_requests_total${k} ${v}`);
  out.push('# HELP lms_http_request_duration_seconds Thời gian trả lời yêu cầu HTTP', '# TYPE lms_http_request_duration_seconds histogram');
  for (const [k, d] of durCount) {
    const base = k.slice(1, -1);
    BUCKETS.forEach((b, i) => out.push(`lms_http_request_duration_seconds_bucket{${base},le="${b}"} ${d.buckets[i]}`));
    out.push(`lms_http_request_duration_seconds_bucket{${base},le="+Inf"} ${d.count}`);
    out.push(`lms_http_request_duration_seconds_sum{${base}} ${d.sum}`, `lms_http_request_duration_seconds_count{${base}} ${d.count}`);
  }
  const mem = process.memoryUsage();
  const proc: Gauge[] = [
    { name: 'process_resident_memory_bytes', help: 'Bộ nhớ thường trú của tiến trình API', value: mem.rss },
    { name: 'nodejs_heap_used_bytes', help: 'Heap V8 đang dùng', value: mem.heapUsed },
    { name: 'nodejs_eventloop_lag_p99_seconds', help: 'Độ trễ vòng lặp sự kiện (phân vị 99)', value: loop.percentile(99) / 1e9 },
    { name: 'process_uptime_seconds', help: 'Thời gian tiến trình API đã chạy', value: process.uptime() },
  ];
  const seen = new Set<string>();
  for (const g of [...proc, ...gauges]) {
    if (!seen.has(g.name)) { out.push(`# HELP ${g.name} ${g.help}`, `# TYPE ${g.name} gauge`); seen.add(g.name); }
    out.push(`${g.name}${g.labels ? labels(g.labels) : ''} ${Number.isFinite(g.value) ? g.value : 'NaN'}`);
  }
  return out.join('\n') + '\n';
}
