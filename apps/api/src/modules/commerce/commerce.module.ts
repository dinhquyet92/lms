import { Module } from '@nestjs/common';
import { CommerceController } from './commerce.controller.js';
import { CommerceService } from './commerce.service.js';
import { ReportsService } from './reports.service.js';
import { SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

@Module({ controllers: [CommerceController, SalesController], providers: [CommerceService, SalesService, ReportsService] })
export class CommerceModule {}
