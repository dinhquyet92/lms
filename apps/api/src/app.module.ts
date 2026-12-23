import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LmsThrottlerGuard, RedisThrottlerStorage } from './common/throttle.js';
import { CommonModule } from './common/common.module.js';
import { CsrfGuard, SessionGuard } from './common/auth.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { EnrollmentModule } from './modules/enrollment/enrollment.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { OaiModule } from './modules/oai/oai.module.js';
import { LearningModule } from './modules/learning/learning.module.js';
import { CommerceModule } from './modules/commerce/commerce.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { AssessmentModule } from './modules/assessment/assessment.module.js';
import { PackagesModule } from './modules/packages/packages.module.js';
import { XapiModule } from './modules/xapi/xapi.module.js';
import { LtiModule } from './modules/lti/lti.module.js';
import { CartridgeModule } from './modules/cartridge/cartridge.module.js';
import { BadgesModule } from './modules/badges/badges.module.js';
import { SystemModule } from './modules/system/system.module.js';
import { LibraryModule } from './modules/library/library.module.js';

@Module({
  imports: [
    // Hạn mức chung mỗi phút cho mỗi tài khoản (đã đăng nhập) hoặc mỗi IP (chưa đăng nhập); đoạn video có chữ ký không tính
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN ?? 600) }], storage: new RedisThrottlerStorage() }),
    CommonModule, EnrollmentModule, IdentityModule, CatalogModule, LearningModule, CommerceModule, ProjectsModule, AdminModule, MediaModule, ContentModule, AssessmentModule, PackagesModule, XapiModule, LtiModule, CartridgeModule, BadgesModule, SystemModule, LibraryModule, OaiModule,
  ],
  providers: [
    // Thứ tự: CSRF, phiên đăng nhập, rồi mới giới hạn yêu cầu (để đếm theo tài khoản)
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: LmsThrottlerGuard },
  ],
})
export class AppModule {}
