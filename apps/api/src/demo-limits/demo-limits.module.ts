import { Module } from '@nestjs/common';
import { DemoLimitsService } from './demo-limits.service';
import { UploadLimitsGuard } from './upload-limits.guard';

@Module({
  providers: [DemoLimitsService, UploadLimitsGuard],
  exports: [DemoLimitsService, UploadLimitsGuard],
})
export class DemoLimitsModule {}
