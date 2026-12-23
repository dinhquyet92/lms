import { Module } from '@nestjs/common';
import { OaiController } from './oai.controller.js';

@Module({ controllers: [OaiController] })
export class OaiModule {}
