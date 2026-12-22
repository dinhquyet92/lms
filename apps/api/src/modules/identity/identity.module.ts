import { Module } from '@nestjs/common';
import { IdentityController } from './identity.controller.js';
import { MeController } from './me.controller.js';
import { IdentityService } from './identity.service.js';
import { SsoController } from './sso.controller.js';
import { SsoService } from './sso.service.js';

@Module({ controllers: [IdentityController, MeController, SsoController], providers: [IdentityService, SsoService], exports: [IdentityService, SsoService] })
export class IdentityModule {}
