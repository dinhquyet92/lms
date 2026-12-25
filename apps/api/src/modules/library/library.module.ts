import { Global, Module } from '@nestjs/common';
import { LibraryController, LibraryWebhookController } from './library.controller.js';
import { LibraryService } from './library.service.js';

/** Thư viện số DSpace. Toàn cục để trang học (LearningModule) dùng được LibraryService. */
@Global()
@Module({ controllers: [LibraryController, LibraryWebhookController], providers: [LibraryService], exports: [LibraryService] })
export class LibraryModule {}
