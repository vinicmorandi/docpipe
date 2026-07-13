import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/prisma';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    // Módulos de feature (documents, review, metrics) entram a partir da etapa 1.
  ],
  controllers: [HealthController],
})
export class AppModule {}
