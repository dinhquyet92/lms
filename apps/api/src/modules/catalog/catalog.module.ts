import { Module } from '@nestjs/common';
import { AuthoringController } from './authoring.controller.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

@Module({ controllers: [CatalogController, AuthoringController], providers: [CatalogService], exports: [CatalogService] })
export class CatalogModule {}
