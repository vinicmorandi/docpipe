import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { documentQueuedMessageSchema } from '@app/contracts';
import { QUEUE_PORT, QueuePort } from '@app/queue';

/**
 * Consumidor da fila de documentos. Na etapa 1 só valida o contrato (Zod) e
 * loga — prova que o cano API → fila → worker está inteiro. O pipeline real
 * (classificação → extração → validação → persistência) substitui o corpo do
 * handler na etapa 2.
 */
@Injectable()
export class DocumentsConsumer implements OnModuleInit {
  private readonly logger = new Logger(DocumentsConsumer.name);
  private readonly queueName: string;

  constructor(
    @Inject(QUEUE_PORT) private readonly queue: QueuePort,
    config: ConfigService,
  ) {
    this.queueName = config.get<string>('QUEUE_DOCUMENTS', 'documents.process');
  }

  async onModuleInit(): Promise<void> {
    await this.queue.consume(this.queueName, async (raw) => {
      // Mensagem inválida lança ZodError → nack sem requeue (ver adapter).
      const message = documentQueuedMessageSchema.parse(raw);
      this.logger.log(
        `Documento recebido da fila: ${message.documentId} — pipeline entra na etapa 2`,
      );
      await Promise.resolve();
    });
  }
}
