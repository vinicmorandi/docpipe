import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@app/prisma';
import { QueueModule } from '@app/queue';
import { DocumentsConsumer } from './documents.consumer';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    QueueModule,
  ],
  providers: [DocumentsConsumer],
})
export class WorkerModule {}
