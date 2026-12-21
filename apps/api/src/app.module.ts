import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CommonModule } from './common/common.module.js';
import { CsrfGuard, SessionGuard } from './common/auth.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { EnrollmentModule } from './modules/enrollment/enrollment.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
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

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN ?? 600) }]),
    CommonModule, EnrollmentModule, IdentityModule, CatalogModule, LearningModule, CommerceModule, ProjectsModule, AdminModule, MediaModule, ContentModule, AssessmentModule, PackagesModule, XapiModule, LtiModule, CartridgeModule, BadgesModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
})
export class AppModule {}
