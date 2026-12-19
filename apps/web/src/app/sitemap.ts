import type { MetadataRoute } from 'next';

const API = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';
const WEB = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const courses: { slug: string; updatedAt: string }[] = await fetch(`${API}/courses`, { cache: 'no-store' }).then((r) => r.json()).catch(() => []);
  return [
    { url: `${WEB}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${WEB}/search`, changeFrequency: 'daily' },
    { url: `${WEB}/business`, changeFrequency: 'monthly' },
    ...courses.map((c) => ({ url: `${WEB}/courses/${c.slug}`, lastModified: new Date(c.updatedAt), changeFrequency: 'weekly' as const, priority: 0.8 })),
  ];
}
