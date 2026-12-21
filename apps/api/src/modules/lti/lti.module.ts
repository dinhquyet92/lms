import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { LtiController } from './lti.controller.js';

@Module({ imports: [IdentityModule], controllers: [LtiController] })
export class LtiModule {}
