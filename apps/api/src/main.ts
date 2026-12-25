import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { assertRuntimeConfig, openApiEnabled } from './common/config.js';
import { edgeFilter } from './common/auth.js';
import { metricsMiddleware } from './common/metrics.js';

// Tiền lưu BigInt; trả JSON dạng số (an toàn với số tiền VND thực tế)
(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};

async function bootstrap() {
  assertRuntimeConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback'); // chỉ tin X-Forwarded-For từ proxy nội bộ
  app.use(edgeFilter); // chặn /admin, /pkg, /xapi, /docs khi đi vào qua tên miền không đúng
  app.use(metricsMiddleware); // đếm yêu cầu và thời gian trả lời cho /metrics
  app.use(helmet());
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  // Tài liệu OpenAPI: /docs (giao diện) và /docs-json (đặc tả). Khi chạy thật chỉ mở trong mạng nội bộ.
  if (openApiEnabled()) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('LMS API').setVersion('0.2')
      .setDescription('API nền tảng LMS bán khóa học. Phiên đăng nhập bằng cookie lms_sid; mọi yêu cầu ghi cần header x-lms-csrf: 1.')
      .addCookieAuth('lms_sid (chạy thật: __Host-lms_sid)').build());
    SwaggerModule.setup('docs', app, doc);
  }
  await app.listen(process.env.PORT ?? 4000, process.env.HOST ?? '127.0.0.1');
}
await bootstrap();
