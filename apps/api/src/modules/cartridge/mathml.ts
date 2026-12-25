import { XMLParser } from 'fast-xml-parser';

/**
 * MathML (Presentation) sang LaTeX cho phần thường gặp: số, biến, toán tử, phân số, mũ, chỉ số, căn, ngoặc, ký hiệu Hy Lạp,
 * tổng, tích phân. Gói Common Cartridge từ Moodle, Canvas hay Word thường mang MathML không có chú thích LaTeX.
 * Gặp thẻ lạ thì lấy chữ bên trong; không dựng được thì trả null (người gọi để nguyên). Kết quả đi qua KaTeX với trust: false.
 */
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, trimValues: true, processEntities: true });

const GREEK: Record<string, string> = {
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\epsilon', ζ: '\\zeta', η: '\\eta', θ: '\\theta', λ: '\\lambda', μ: '\\mu', π: '\\pi', ρ: '\\rho', σ: '\\sigma', τ: '\\tau', φ: '\\phi', χ: '\\chi', ψ: '\\psi', ω: '\\omega',
  Γ: '\\Gamma', Δ: '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Π: '\\Pi', Σ: '\\Sigma', Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
};
const OPS: Record<string, string> = {
  '×': '\\times', '÷': '\\div', '·': '\\cdot', '±': '\\pm', '∓': '\\mp', '≤': '\\le', '≥': '\\ge', '≠': '\\ne', '≈': '\\approx', '≡': '\\equiv', '∞': '\\infty',
  '→': '\\to', '←': '\\leftarrow', '⇒': '\\Rightarrow', '⇔': '\\Leftrightarrow', '∈': '\\in', '∉': '\\notin', '⊂': '\\subset', '⊆': '\\subseteq', '∪': '\\cup', '∩': '\\cap',
  '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∂': '\\partial', '∇': '\\nabla', '√': '\\sqrt', '−': '-', '∀': '\\forall', '∃': '\\exists', '…': '\\ldots', '′': "'",
  '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '&': '\\&', '_': '\\_',
};
// Ký tự `$` không đi vào công thức: sẽ phá dấu phân cách `$...$`, nên bỏ qua cả công thức
const esc = (t: string) => [...t].map((c) => GREEK[c] ?? OPS[c] ?? c).join(' ').replace(/\s+/g, ' ').trim();
const MAX_NODES = 2000;

type N = Record<string, any>;
const tagOf = (n: N) => Object.keys(n).find((k) => k !== ':@') ?? '#text';

function kids(n: N): N[] { const t = tagOf(n); return Array.isArray(n[t]) ? n[t] : []; }
function text(nodes: N[]): string { return nodes.map((n) => (tagOf(n) === '#text' ? String(n['#text']) : text(kids(n)))).join(''); }

export function mathmlToLatex(xml: string): string | null {
  let count = 0;
  const seq = (nodes: N[]): string => nodes.map(one).filter(Boolean).join(' ');
  const arg = (n: N | undefined) => `{${n ? one(n) : ''}}`;
  function one(n: N): string {
    if (++count > MAX_NODES) throw new Error('quá lớn');
    const t = tagOf(n);
    const c = kids(n);
    switch (t) {
      case '#text': return esc(String(n['#text']));
      case 'mi': case 'mn': case 'mtext': {
        const s = text(c);
        if (t === 'mtext') return s.trim() ? `\\text{${s.replace(/[\\{}$%&#_^~]/g, '')}}` : '';
        return t === 'mi' && s.length > 1 && /^[A-Za-z]+$/.test(s) ? `\\mathrm{${s}}` : esc(s);
      }
      case 'mo': return esc(text(c));
      case 'mrow': case 'math': case 'mstyle': case 'mpadded': case 'mphantom': return seq(c);
      case 'semantics': return seq(c.filter((x) => tagOf(x) !== 'annotation' && tagOf(x) !== 'annotation-xml'));
      case 'mfrac': return `\\frac${arg(c[0])}${arg(c[1])}`;
      case 'msup': return `{${c[0] ? one(c[0]) : ''}}^${arg(c[1])}`;
      case 'msub': return `{${c[0] ? one(c[0]) : ''}}_${arg(c[1])}`;
      case 'msubsup': return `{${c[0] ? one(c[0]) : ''}}_${arg(c[1])}^${arg(c[2])}`;
      case 'mover': return `\\overset${arg(c[1])}${arg(c[0])}`;
      case 'munder': return `{${c[0] ? one(c[0]) : ''}}_${arg(c[1])}`;
      case 'munderover': return `{${c[0] ? one(c[0]) : ''}}_${arg(c[1])}^${arg(c[2])}`;
      case 'msqrt': return `\\sqrt{${seq(c)}}`;
      case 'mroot': return `\\sqrt[${c[1] ? one(c[1]) : ''}]${arg(c[0])}`;
      case 'mfenced': {
        const open = n[':@']?.['@_open'] ?? '('; const close = n[':@']?.['@_close'] ?? ')';
        const l = open === '' ? '.' : open === '{' ? '\\{' : open; const r = close === '' ? '.' : close === '}' ? '\\}' : close;
        return `\\left${l}${c.map(one).join(', ')}\\right${r}`;
      }
      case 'mspace': return '\\ ';
      case 'mtable': return `\\begin{matrix}${c.map((row) => kids(row).map((cell) => seq(kids(cell))).join(' & ')).join(' \\\\ ')}\\end{matrix}`;
      case 'annotation': case 'annotation-xml': return '';
      default: return seq(c);
    }
  }
  try {
    const doc = parser.parse(xml) as N[];
    const math = doc.find((n) => tagOf(n) === 'math');
    if (!math) return null;
    const tex = one(math).replace(/\s+/g, ' ').trim();
    return tex && !tex.includes('$') && tex.length <= 2000 ? tex : null;
  } catch { return null; }
}
