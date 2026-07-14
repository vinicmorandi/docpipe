import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/prisma';
import { DocumentsModule } from './documents/documents.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    DocumentsModule,
    // review e metrics entram na etapa 3.
  ],
  controllers: [HealthController],
})
export class AppModule {}
