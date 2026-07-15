import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmModule } from '@app/llm';
import { PrismaModule } from '@app/prisma';
import { QueueModule } from '@app/queue';
import { StorageModule } from '@app/storage';
import { DocumentsConsumer } from './documents.consumer';
import { ClassifierService } from './processing/classifier.service';
import { DocumentProcessorService } from './processing/document-processor.service';
import { ExtractorService } from './processing/extractor.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    QueueModule,
    StorageModule,
    LlmModule,
  ],
  providers: [
    DocumentsConsumer,
    DocumentProcessorService,
    ClassifierService,
    ExtractorService,
  ],
})
export class WorkerModule {}
