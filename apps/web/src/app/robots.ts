import type { MetadataRoute } from 'next';

const WEB = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/learn/', '/checkout/', '/orders/', '/account', '/my-learning', '/api/', '/mock-vnpay'] }], sitemap: `${WEB}/sitemap.xml` };
}
