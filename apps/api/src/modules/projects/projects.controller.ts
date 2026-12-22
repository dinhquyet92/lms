import {
  BadRequestException, Body, Controller, Get, Param, Patch, Post, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { CurrentUser, Public, Roles, type AuthUser } from '../../common/auth.js';
import { AuditService } from '../../common/audit.service.js';
import { ProjectsService } from './projects.service.js';
import { withImportSlot } from '../../common/zip-limits.js';

class CreateProjectDto {
  @IsOptional() @IsUUID() orgId?: string;
  @IsOptional() @IsString() @MaxLength(120) orgName?: string;
  @IsString() @MinLength(2) @MaxLength(160) name: string;
  @IsString() @MaxLength(60) contractNo: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) seats: number;
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) courseIds: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class InviteDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsString({ each: true }) emails: string[];
}
class CodesDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1000) count: number;
}
class PaidDto {
  @IsBoolean() paid: boolean;
}
class RedeemDto {
  @IsString() @MaxLength(40) code: string;
}

@Controller()
export class ProjectsController {
  constructor(private svc: ProjectsService, private audit: AuditService) {}

  @Roles('ORG_MANAGER') @Get('admin/projects')
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  /** Đơn vị khách hàng có sẵn, để chọn khi tạo dự án */
  @Roles() @Get('admin/organizations')
  orgs() {
    return this.svc.organizations();
  }

  @Roles() @Post('admin/projects')
  create(@Body() dto: CreateProjectDto, @CurrentUser() u: AuthUser) {
    return this.svc.create(u, dto);
  }

  @Roles('ORG_MANAGER') @Get('admin/projects/:id')
  detail(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.detail(u, id);
  }

  @Roles() @Patch('admin/projects/:id/contract-paid')
  paid(@Param('id') id: string, @Body() dto: PaidDto, @CurrentUser() u: AuthUser) {
    return this.svc.setContractPaid(u, id, dto.paid);
  }

  @Roles() @Post('admin/projects/:id/import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  import(@Param('id') id: string, @UploadedFile() file: { buffer: Buffer } | undefined, @CurrentUser() u: AuthUser) {
    if (!file) throw new BadRequestException('Chưa chọn file');
    return withImportSlot(() => this.svc.importExcel(u, id, file.buffer));
  }

  @Roles() @Post('admin/projects/:id/invite')
  invite(@Param('id') id: string, @Body() dto: InviteDto, @CurrentUser() u: AuthUser) {
    return this.svc.invite(u, id, dto.emails);
  }

  @Roles() @Post('admin/projects/:id/codes')
  codes(@Param('id') id: string, @Body() dto: CodesDto, @CurrentUser() u: AuthUser) {
    return this.svc.generateCodes(u, id, dto.count);
  }

  @Roles() @Post('admin/projects/:id/members/:memberId/remove')
  remove(@Param('id') id: string, @Param('memberId') memberId: string, @CurrentUser() u: AuthUser) {
    return this.svc.removeMember(u, id, memberId);
  }

  @Roles('ORG_MANAGER') @Get('admin/projects/:id/report')
  report(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.report(u, id);
  }

  @Roles('ORG_MANAGER') @Get('admin/projects/:id/report.xlsx')
  async reportXlsx(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const { name, buf } = await this.svc.reportXlsx(u, id);
    await this.audit.log(u, 'report.export', 'Project', id, { file: name });
    res.attachment(name).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buf);
  }

  @Roles() @Get('admin/projects-template.xlsx')
  async template(@Res() res: Response) {
    res.attachment('mau-nhap-nguoi-hoc.xlsx').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(await this.svc.templateXlsx());
  }

  // ─── Người học ───
  @Public() @Get('invites/:token')
  inviteInfo(@Param('token') token: string) {
    return this.svc.inviteInfo(token);
  }

  @Post('invites/:token/accept')
  accept(@Param('token') token: string, @CurrentUser() u: AuthUser) {
    return this.svc.acceptInvite(u, token);
  }

  /** Giới hạn số lần nhập để chống dò mã. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('activate')
  redeem(@Body() dto: RedeemDto, @CurrentUser() u: AuthUser) {
    return this.svc.redeemCode(u, dto.code);
  }
}
