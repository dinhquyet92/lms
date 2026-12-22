// Chuẩn bị bucket trên kho S3 (SeaweedFS trong docker compose, hoặc kho S3 khác): tạo bucket nếu chưa có, đặt CORS.
// Chạy một lần sau khi dựng, và chạy lại khi đổi tên miền:
//   docker compose run --rm migrate node scripts/s3-init.mjs https://quantri.example.vn [https://hocvien.example.vn]
// Đối số thứ nhất (mặc định ADMIN_ORIGIN): nguồn trang quản trị, được PUT (giảng viên tải video thẳng lên kho).
// Đối số thứ hai (mặc định WEB_ORIGIN): nguồn trang học viên, được GET (đoạn video có chữ ký, MEDIA_SEGMENTS=signed).
// Đọc S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY như API. Bucket không mở công khai.
import { CreateBucketCommand, GetBucketCorsCommand, HeadBucketCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';

const [adminOrigin = process.env.ADMIN_ORIGIN, learnerOrigin = process.env.WEB_ORIGIN] = process.argv.slice(2);
const isOrigin = (o) => { try { const u = new URL(o); return u.origin === o.replace(/\/$/, ''); } catch { return false; } };
const fail = (m) => { console.error(`Lỗi: ${m}`); process.exit(1); };
if (!adminOrigin || !isOrigin(adminOrigin)) fail('cần nguồn trang quản trị, ví dụ: node scripts/s3-init.mjs https://quantri.example.vn');
if (learnerOrigin && !isOrigin(learnerOrigin)) fail(`nguồn trang học viên không hợp lệ: ${learnerOrigin}`);
if (!process.env.S3_ACCESS_KEY || !process.env.S3_SECRET_KEY) fail('thiếu S3_ACCESS_KEY hoặc S3_SECRET_KEY trong .env');

const Bucket = process.env.S3_BUCKET ?? 'lms';
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT || undefined,
  region: process.env.S3_REGION ?? 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY },
});

const exists = await s3.send(new HeadBucketCommand({ Bucket })).then(() => true, (e) => {
  if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchBucket') return false;
  fail(`không gọi được kho ${process.env.S3_ENDPOINT || 'AWS S3'} (${e?.name ?? e}): kiểm tra địa chỉ và khóa`);
});
if (!exists) {
  await s3.send(new CreateBucketCommand({ Bucket }));
  console.log(`✓ Đã tạo bucket ${Bucket}`);
} else console.log(`✓ Bucket ${Bucket} đã có`);

const strip = (o) => o.replace(/\/$/, '');
const CORSRules = [
  { AllowedOrigins: [strip(adminOrigin)], AllowedMethods: ['PUT'], AllowedHeaders: ['content-type'], MaxAgeSeconds: 3600 },
  ...(learnerOrigin ? [{ AllowedOrigins: [strip(learnerOrigin)], AllowedMethods: ['GET', 'HEAD'], AllowedHeaders: ['*'], MaxAgeSeconds: 3600 }] : []),
];
await s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules } }));
const back = (await s3.send(new GetBucketCorsCommand({ Bucket }))).CORSRules ?? [];
for (const r of back) console.log(`✓ CORS: ${r.AllowedOrigins.join(', ')} được ${r.AllowedMethods.join(', ')}`);
if (back.length !== CORSRules.length) fail('kho không lưu đủ quy tắc CORS');
