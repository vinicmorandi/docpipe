import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/prisma';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    // O pipeline (classificação → extração → validação → persistência) entra na etapa 2.
  ],
})
export class WorkerModule {}
