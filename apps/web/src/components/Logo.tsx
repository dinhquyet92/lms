import Link from 'next/link';

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="logo" aria-label="Học Viện LMS, trang chủ">
      <span className="logo-mark">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3 8.5 12 4l9 4.5-9 4.5-9-4.5Z" fill="#fff" />
          <path d="M7 11v4.2c0 .6.4 1.2 1 1.5 2.6 1.3 5.4 1.3 8 0 .6-.3 1-.9 1-1.5V11" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
      <span className="logo-text">Học Viện LMS</span>
    </Link>
  );
}
