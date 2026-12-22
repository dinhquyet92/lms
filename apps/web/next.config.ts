import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

// Trình duyệt chỉ nói chuyện với web; /api/* được chuyển tiếp sang API NestJS.
// Cùng một nguồn nên cookie phiên httpOnly, SameSite=Lax hoạt động mà không cần CORS.
const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Bản build tự chứa (.next/standalone): image chỉ chép server.js và thư viện thật sự dùng, không chép cả kho mã.
  // Gốc truy vết là thư mục gốc monorepo để lấy được @lms/ui và thư viện trong node_modules của pnpm.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@lms/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API}/:path*` }];
  },
  async redirects() {
    return [{ source: '/me', destination: '/my-learning', permanent: false }];
  },
};

export default nextConfig;
