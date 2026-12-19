import { BarChart3, Blocks, Building2, Code2, FileSpreadsheet, KanbanSquare, Mic, PenTool, ShieldCheck, Sparkles } from 'lucide-react';

const MAP: Record<string, any> = {
  'Lập trình': Code2, 'Dữ liệu': BarChart3, 'An toàn thông tin': ShieldCheck, 'Quản lý': KanbanSquare, 'Thiết kế': PenTool,
  'Kỹ năng mềm': Mic, 'Tin học văn phòng': FileSpreadsheet, 'Nội bộ': Building2, 'Hạ tầng': Blocks,
};
export const categoryIcon = (c?: string) => (c && MAP[c]) || Sparkles;
