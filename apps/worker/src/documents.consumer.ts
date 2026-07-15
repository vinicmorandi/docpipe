import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { documentQueuedMessageSchema } from '@app/contracts';
import { QUEUE_PORT, QueuePort } from '@app/queue';
import { DocumentProcessorService } from './processing/document-processor.service';

/**
 * Consumidor da fila de documentos: valida o contrato (Zod) e entrega ao
 * pipeline. Falhas de negócio são absorvidas pelo processor (status FAILED);
 * só mensagem malformada lança → nack sem requeue (ver adapter).
 */
@Injectable()
export class DocumentsConsumer implements OnModuleInit {
  private readonly logger = new Logger(DocumentsConsumer.name);
  private readonly queueName: string;

  constructor(
    @Inject(QUEUE_PORT) private readonly queue: QueuePort,
    private readonly processor: DocumentProcessorService,
    config: ConfigService,
  ) {
    this.queueName = config.get<string>('QUEUE_DOCUMENTS', 'documents.process');
  }

  async onModuleInit(): Promise<void> {
    await this.queue.consume(this.queueName, async (raw) => {
      const message = documentQueuedMessageSchema.parse(raw);
      this.logger.log(`Documento recebido da fila: ${message.documentId}`);
      await this.processor.process(message.documentId);
    });
  }
}
