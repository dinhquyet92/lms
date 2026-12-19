/** Minh họa trang chủ: màn hình học với video, mục lục và chứng chỉ, vẽ bằng SVG. */
export function HeroArt() {
  return (
    <svg viewBox="0 0 480 360" className="hero-art" role="img" aria-label="Minh họa màn hình học trực tuyến">
      <rect width="480" height="360" fill="#dfe8f7" />
      <circle cx="420" cy="40" r="90" fill="#c8d8f3" />
      <rect x="40" y="48" width="320" height="220" rx="14" fill="#fff" />
      <rect x="40" y="48" width="320" height="28" rx="14" fill="#1c1d1f" />
      <rect x="40" y="62" width="320" height="14" fill="#1c1d1f" />
      <circle cx="58" cy="62" r="4" fill="#5f6368" /><circle cx="72" cy="62" r="4" fill="#5f6368" /><circle cx="86" cy="62" r="4" fill="#5f6368" />
      <rect x="56" y="90" width="200" height="112" rx="8" fill="#0056d2" />
      <path d="M148 132 L 172 146 L 148 160 Z" fill="#fff" />
      <rect x="56" y="214" width="200" height="6" rx="3" fill="#e2e4e8" /><rect x="56" y="214" width="122" height="6" rx="3" fill="#0056d2" />
      <rect x="56" y="232" width="140" height="10" rx="5" fill="#c9cdd3" /><rect x="56" y="248" width="90" height="8" rx="4" fill="#e2e4e8" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <rect x="270" y={92 + i * 30} width="14" height="14" rx="3" fill={i < 3 ? '#1c1d1f' : '#fff'} stroke="#1c1d1f" strokeWidth="1.5" />
          {i < 3 && <path d={`M273 ${99 + i * 30} l3 3 l5 -6`} stroke="#fff" strokeWidth="1.8" fill="none" />}
          <rect x="292" y={95 + i * 30} width={i % 2 ? 44 : 56} height="8" rx="4" fill="#c9cdd3" />
        </g>
      ))}
      <rect x="250" y="196" width="190" height="128" rx="12" fill="#fff" stroke="#e2e4e8" />
      <rect x="250" y="196" width="8" height="128" rx="4" fill="#0056d2" />
      <rect x="274" y="216" width="70" height="8" rx="4" fill="#0056d2" />
      <rect x="274" y="236" width="128" height="14" rx="5" fill="#1f1f1f" />
      <rect x="274" y="258" width="96" height="8" rx="4" fill="#c9cdd3" />
      <rect x="380" y="270" width="40" height="40" rx="4" fill="#1f1f1f" />
      <rect x="386" y="276" width="10" height="10" fill="#fff" /><rect x="404" y="276" width="10" height="10" fill="#fff" /><rect x="386" y="294" width="10" height="10" fill="#fff" />
      <circle cx="96" cy="306" r="26" fill="#137333" /><path d="M84 306 l8 8 l16 -16" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
