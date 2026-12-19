import { Global, Module } from '@nestjs/common';
import { EnrollmentService } from './enrollment.service.js';

@Global()
@Module({ providers: [EnrollmentService], exports: [EnrollmentService] })
export class EnrollmentModule {}
