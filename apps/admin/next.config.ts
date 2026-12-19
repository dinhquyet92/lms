import type { NextConfig } from 'next';

// Back-office chạy riêng (cổng 3001, sau VPN khi triển khai thật) và cũng chuyển tiếp /api sang API NestJS.
const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@lms/ui'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API}/:path*` }];
  },
};

export default nextConfig;
