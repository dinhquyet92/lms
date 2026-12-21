import { Module } from '@nestjs/common';
import { LrsController } from './lrs.controller.js';

@Module({ controllers: [LrsController] })
export class XapiModule {}
