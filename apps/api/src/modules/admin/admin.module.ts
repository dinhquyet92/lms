import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { IdentityModule } from '../identity/identity.module.js';

@Module({ imports: [IdentityModule], controllers: [AdminController] })
export class AdminModule {}
