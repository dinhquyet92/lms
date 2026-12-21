import { Module } from '@nestjs/common';
import { AssessmentController } from './assessment.controller.js';

@Module({ controllers: [AssessmentController] })
export class AssessmentModule {}
