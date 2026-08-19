import { Module } from '@nestjs/common';
import { QueueModule } from '@app/queue';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';

@Module({
  imports: [QueueModule],
  controllers: [MetricsController],
  providers: [MetricsService],
})
export class MetricsModule {}
