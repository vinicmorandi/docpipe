import { Module } from '@nestjs/common';
import { QueueModule } from '@app/queue';
import { StorageModule } from '@app/storage';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [StorageModule, QueueModule],
  controllers: [DocumentsController],
  providers: [DocumentsService],
})
export class DocumentsModule {}
