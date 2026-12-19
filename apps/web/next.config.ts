import type { NextConfig } from 'next';

// Trình duyệt chỉ nói chuyện với web; /api/* được chuyển tiếp sang API NestJS.
// Cùng một nguồn nên cookie phiên httpOnly, SameSite=Lax hoạt động mà không cần CORS.
const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@lms/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API}/:path*` }];
  },
  async redirects() {
    return [{ source: '/me', destination: '/my-learning', permanent: false }];
  },
};

export default nextConfig;
