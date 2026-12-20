import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

/**
 * Kho file đứng sau một giao diện chung (thiết kế: "mọi nhà cung cấp bên ngoài đứng sau adapter").
 * - local: thư mục trên máy (demo trên môi trường cloud)
 * - s3: mọi kho chuẩn S3: UniMinIO cho demo trên máy Dell, SeaweedFS hoặc Garage khi chạy thật
 */
export interface Storage {
  readonly driver: string;
  put(key: string, body: Buffer | Readable, contentType?: string): Promise<void>;
  get(key: string): Promise<Readable>;
  getBuffer(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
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
}

export class S3Storage implements Storage {
  readonly driver = 's3';
  private s3: S3Client;
  private bucket: string;
  constructor() {
    this.bucket = process.env.S3_BUCKET ?? 'lms';
    this.s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT, // ví dụ http://unifminio.local:9000
      region: process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true, // MinIO, SeaweedFS, Garage dùng kiểu đường dẫn
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY ?? '', secretAccessKey: process.env.S3_SECRET_KEY ?? '' },
    });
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
    const list = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: safeKey(prefix) }));
    for (const o of list.Contents ?? []) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: o.Key! }));
  }
}

let instance: Storage | null = null;
export function storage(): Storage {
  instance ??= process.env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
  return instance;
}
