/**
 * Ảnh bìa khóa học dựng bằng SVG, ổn định theo slug: mỗi khóa một bố cục hình học riêng
 * trên màu của khóa. Dùng khi giảng viên chưa tải ảnh bìa riêng.
 */
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
function rng(seed: number) { return () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909)), ((seed ^= seed >>> 16) >>> 0) / 4294967296); }
const mix = (hex: string, to: string, t: number) => {
  const a = hex.match(/\w\w/g)!.map((x) => parseInt(x, 16)), b = to.match(/\w\w/g)!.map((x) => parseInt(x, 16));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
};

export function CourseArt({ slug, color, className, label, icon: Icon }: { slug: string; color: string; className?: string; label?: string; icon?: React.ComponentType<any> }) {
  const r = rng(hash(slug));
  const base = color.replace('#', '');
  const deep = mix(base, '000000', 0.35), light = mix(base, 'ffffff', 0.25), pale = mix(base, 'ffffff', 0.82);
  const variant = hash(slug) % 4;
  const shapes: React.ReactNode[] = [];
  // vị trí biểu tượng lĩnh vực trong từng bố cục: x, y, cỡ
  const box = ([[63, 67, 56], [222, 64, 56], [238, 68, 48], [226, 68, 48]] as const)[variant];
  if (variant === 0) {
    // vòng cung đồng tâm ở góc
    for (let i = 6; i > 0; i--) shapes.push(<circle key={i} cx={320} cy={180} r={i * 34} fill="none" stroke={i % 2 ? light : pale} strokeOpacity={0.5} strokeWidth={14} />);
    shapes.push(<rect key="b" x={36} y={40} width={110} height={110} rx={18} fill={pale} opacity={0.95} />);

  } else if (variant === 1) {
    // dải chéo
    for (let i = 0; i < 7; i++) shapes.push(<rect key={i} x={-80 + i * 70} y={-40} width={34} height={320} fill={i % 3 === 0 ? pale : light} opacity={0.35 + r() * 0.3} transform="rotate(28 160 90)" />);
    shapes.push(<circle key="c" cx={250} cy={92} r={52} fill={pale} />);

  } else if (variant === 2) {
    // lưới chấm và khối
    for (let x = 0; x < 9; x++) for (let y = 0; y < 5; y++) shapes.push(<circle key={`${x}-${y}`} cx={190 + x * 16} cy={26 + y * 16} r={2.4} fill={pale} opacity={0.6} />);
    shapes.push(<rect key="a" x={40} y={84} width={150} height={64} rx={10} fill={pale} />);
    shapes.push(<rect key="b" x={56} y={100} width={70} height={10} rx={5} fill={deep} />);
    shapes.push(<rect key="c" x={56} y={120} width={110} height={10} rx={5} fill={light} />);
    shapes.push(<circle key="d" cx={262} cy={92} r={44} fill={pale} />);
  } else {
    // sóng
    for (let i = 0; i < 5; i++) {
      const y = 40 + i * 30;
      shapes.push(<path key={i} d={`M-10 ${y} C 60 ${y - 26}, 120 ${y + 26}, 190 ${y} S 320 ${y - 26}, 340 ${y}`} fill="none" stroke={i % 2 ? pale : light} strokeWidth={10} strokeOpacity={0.55} strokeLinecap="round" />);
    }
    shapes.push(<rect key="s" x={214} y={56} width={72} height={72} rx={36} fill={pale} />);

  }
  return (
    <svg viewBox="0 0 320 180" className={className} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} preserveAspectRatio="xMidYMid slice">
      <rect width="320" height="180" fill={`#${base}`} />
      <rect width="320" height="180" fill={deep} opacity={0.25} />
      {shapes}
      {Icon && <Icon x={box[0]} y={box[1]} width={box[2]} height={box[2]} color={deep} strokeWidth={1.7} aria-hidden="true" />}
    </svg>
  );
}
