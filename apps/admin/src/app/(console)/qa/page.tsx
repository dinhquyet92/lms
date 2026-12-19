import Link from 'next/link';
import { initials, relTime } from '@lms/ui/format';
import { serverApi, SITE_URL } from '@/lib/server';
import { PageHead } from '@/components/PageHead';
import { ReplyBox } from './ReplyBox';

export const metadata = { title: 'Hỏi đáp' };

export default async function QA({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const f = (await searchParams).f ?? 'open';
  const all: any[] = await serverApi('/admin/discussions');
  const list = f === 'open' ? all.filter((d) => !d.answered) : all;
  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <PageHead title="Hỏi đáp của học viên" sub="Câu hỏi học viên đặt dưới từng bài học. Câu trả lời của giảng viên được đánh dấu riêng." />
      <div className="toolbar"><div className="seg"><Link className={f === 'open' ? 'on' : ''} href="/qa">Chưa trả lời ({all.filter((d) => !d.answered).length})</Link><Link className={f === 'all' ? 'on' : ''} href="/qa?f=all">Tất cả ({all.length})</Link></div></div>
      <div className="stack">
        {list.map((d) => (
          <div className="card card-pad" key={d.id}>
            <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
              <span className="avatar avatar-sm">{initials(d.authorName)}</span>
              <div className="grow">
                <div className="small"><b>{d.authorName}</b><span className="dot" /><span className="muted">{relTime(d.createdAt)}</span>{d.answered ? <span className="tag tag-ok" style={{ marginLeft: 8 }}>Đã trả lời</span> : <span className="tag tag-warn" style={{ marginLeft: 8 }}>Chờ trả lời</span>}</div>
                <div className="tiny muted" style={{ marginTop: 2 }}><a href={`${SITE_URL}/learn/${d.courseSlug}?lesson=${d.lessonId}`} target="_blank" rel="noreferrer">{d.course}</a> · {d.lesson}</div>
                <p style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{d.body}</p>
                {d.replies.map((r: any) => (
                  <div key={r.id} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', marginTop: 14, paddingLeft: 14, borderLeft: '2px solid var(--line)' }}>
                    <div className="grow"><div className="small"><b>{r.authorName}</b>{r.isStaff && <span className="tag tag-brand" style={{ marginLeft: 8 }}>Giảng viên</span>}<span className="dot" /><span className="muted">{relTime(r.createdAt)}</span></div><p className="small" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{r.body}</p></div>
                  </div>
                ))}
                <ReplyBox id={d.id} />
              </div>
            </div>
          </div>
        ))}
        {!list.length && <div className="card empty"><h4>Không còn câu hỏi nào chờ trả lời</h4>Câu hỏi mới của học viên sẽ hiện ở đây.</div>}
      </div>
    </div>
  );
}
