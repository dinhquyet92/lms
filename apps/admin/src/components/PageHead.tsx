import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';

export function PageHead({ title, sub, back, actions }: { title: string; sub?: React.ReactNode; back?: [string, string]; actions?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {back && <Link className="back" href={back[0]}><ChevronLeft size={16} />{back[1]}</Link>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}
