import { Module } from '@nestjs/common';
import { CartridgeController } from './cartridge.controller.js';

@Module({ controllers: [CartridgeController] })
export class CartridgeModule {}
