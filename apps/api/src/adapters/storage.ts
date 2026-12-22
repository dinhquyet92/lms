import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, PutObjectCommand, S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Kho file đứng sau một giao diện chung (thiết kế: "mọi nhà cung cấp bên ngoài đứng sau adapter").
 * - local: thư mục trên máy (demo trên môi trường cloud)
 * - s3: mọi kho chuẩn S3. Chạy thật: SeaweedFS (dịch vụ seaweedfs trong docker-compose.yml);
 *   kho S3 khác vẫn dùng được: UniMinIO cho demo trên máy Dell, AWS S3
 */
export interface Storage {
  readonly driver: string;
  put(key: string, body: Buffer | Readable, contentType?: string): Promise<void>;
  get(key: string): Promise<Readable>;
  getBuffer(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
  /** Kích thước file (byte), null nếu không có. */
  size(key: string): Promise<number | null>;
  /** URL có chữ ký để trình duyệt tải thẳng lên kho (chỉ kho S3). */
  signedPutUrl?(key: string, contentType: string, expiresSec: number): Promise<string>;
  /** URL có chữ ký để trình duyệt đọc thẳng từ kho (chỉ kho S3). */
  signedGetUrl?(key: string, expiresSec: number): Promise<string>;
}

const safeKey = (key: string) => {
  if (key.includes('..') || key.startsWith('/')) throw new Error(`Khóa file không hợp lệ: ${key}`);
  return key;
};

export class LocalStorage implements Storage {
  readonly driver = 'local';
  constructor(private root = resolve(process.env.STORAGE_DIR ?? './storage')) {}
  private path(key: string) {
    return join(this.root, safeKey(key));
  }
  async put(key: string, body: Buffer | Readable) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    if (Buffer.isBuffer(body)) await writeFile(p, body);
    else await pipeline(body, createWriteStream(p));
  }
  async get(key: string) {
    await stat(this.path(key));
    return createReadStream(this.path(key));
  }
  getBuffer(key: string) {
    return readFile(this.path(key));
  }
  async exists(key: string) {
    return stat(this.path(key)).then(() => true, () => false);
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
  async removePrefix(prefix: string) {
    await rm(this.path(prefix), { recursive: true, force: true });
  }
  async size(key: string) {
    return stat(this.path(key)).then((s) => s.size, () => null);
  }
}

export class S3Storage implements Storage {
  readonly driver = 's3';
  private s3: S3Client;
  /** Ký URL bằng địa chỉ mà trình duyệt đi tới được (thường là tên miền công khai của kho, khác địa chỉ nội bộ). */
  private signer: S3Client;
  private bucket: string;
  constructor() {
    this.bucket = process.env.S3_BUCKET ?? 'lms';
    const opts = (endpoint?: string) => ({
      endpoint, // ví dụ http://seaweedfs:8333 trong docker compose
      region: process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true, // SeaweedFS, MinIO dùng kiểu đường dẫn: http://kho/lms/<khóa>
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' },
    });
    this.s3 = new S3Client(opts(process.env.S3_ENDPOINT));
    // URL ký sẵn không biết trước nội dung file: không gắn mã kiểm (checksum) của thân rỗng vào URL
    this.signer = new S3Client({ ...opts(process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT), requestChecksumCalculation: 'WHEN_REQUIRED' });
  }
  async size(key: string) {
    return this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })).then((r) => Number(r.ContentLength ?? 0), () => null);
  }
  signedPutUrl(key: string, contentType: string, expiresSec: number) {
    return getSignedUrl(this.signer, new PutObjectCommand({ Bucket: this.bucket, Key: safeKey(key), ContentType: contentType }), {
      expiresIn: expiresSec, signableHeaders: new Set(['content-type']),
    });
  }
  signedGetUrl(key: string, expiresSec: number) {
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }), { expiresIn: expiresSec });
  }
  async put(key: string, body: Buffer | Readable, contentType?: string) {
    // Upload của lib-storage tự chia nhiều phần (multipart) cho file lớn
    await new Upload({ client: this.s3, params: { Bucket: this.bucket, Key: safeKey(key), Body: body, ContentType: contentType } }).done();
  }
  async get(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
    return r.Body as Readable;
  }
  async getBuffer(key: string) {
    const chunks: Buffer[] = [];
    for await (const c of await this.get(key)) chunks.push(Buffer.from(c));
    return Buffer.concat(chunks);
  }
  async exists(key: string) {
    return this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })).then(() => true, () => false);
  }
  async remove(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
  }
  async removePrefix(prefix: string) {
    // Một lần liệt kê trả tối đa 1.000 file: lặp tới hết (video dài có nhiều đoạn)
    let token: string | undefined;
    do {
      const list = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: safeKey(prefix), ContinuationToken: token }));
      for (const o of list.Contents ?? []) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: o.Key! }));
      token = list.IsTruncated ? list.NextContinuationToken : undefined;
    } while (token);
  }
}

let instance: Storage | null = null;
export function storage(): Storage {
  instance ??= process.env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
  return instance;
}
