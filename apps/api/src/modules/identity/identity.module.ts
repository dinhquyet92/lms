import { Module } from '@nestjs/common';
import { IdentityController } from './identity.controller.js';
import { MeController } from './me.controller.js';
import { IdentityService } from './identity.service.js';

@Module({ controllers: [IdentityController, MeController], providers: [IdentityService], exports: [IdentityService] })
export class IdentityModule {}
