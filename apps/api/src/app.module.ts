import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/prisma';
import { DemoController } from './demo/demo.controller';
import { DemoLimitsModule } from './demo-limits/demo-limits.module';
import { DocumentsModule } from './documents/documents.module';
import { HealthController } from './health/health.controller';
import { MetricsModule } from './metrics/metrics.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    DemoLimitsModule,
    DocumentsModule,
    MetricsModule,
  ],
  controllers: [DemoController, HealthController],
})
export class AppModule {}
