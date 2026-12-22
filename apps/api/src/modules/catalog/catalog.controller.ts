import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, Public, type AuthUser } from '../../common/auth.js';
import { CatalogService, type SearchParams } from './catalog.service.js';

@Controller()
export class CatalogController {
  constructor(private svc: CatalogService) {}

  @Public() @Get('courses')
  list(@Query() q: SearchParams) {
    return this.svc.search({ q: q.q?.slice(0, 100), category: q.category, level: q.level, price: q.price, sort: q.sort });
  }

  @Public() @Get('courses-facets')
  facets() {
    return this.svc.facets();
  }

  @Public() @Get('courses/:slug/viewer')
  viewer(@Param('slug') slug: string, @CurrentUser() user?: AuthUser) {
    return this.svc.viewer(slug, user);
  }

  @Public() @Get('courses/:slug')
  detail(@Param('slug') slug: string, @CurrentUser() user?: AuthUser) {
    return this.svc.detail(slug, user);
  }

  @Post('courses/:slug/enroll-free')
  enrollFree(@Param('slug') slug: string, @CurrentUser() user: AuthUser) {
    return this.svc.enrollFree(slug, user);
  }
}
