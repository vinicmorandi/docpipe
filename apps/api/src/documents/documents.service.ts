import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Document, ExtractionResult } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '@app/prisma';
import { QUEUE_PORT, QueuePort } from '@app/queue';
import { STORAGE_PORT, StoragePort } from '@app/storage';
import { DocumentQueuedMessage } from '@app/contracts';

export interface UploadResult {
  document: Document;
  /** true quando o mesmo conteúdo (sha256) já tinha sido enviado antes. */
  deduplicated: boolean;
}

export type DocumentWithExtraction = Document & {
  extraction: ExtractionResult | null;
};

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  private readonly queueName: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(QUEUE_PORT) private readonly queue: QueuePort,
    config: ConfigService,
  ) {
    this.queueName = config.get<string>('QUEUE_DOCUMENTS', 'documents.process');
  }

  async upload(file: Express.Multer.File): Promise<UploadResult> {
    // Idempotência: hash do conteúdo como chave — mesmo doc não processa 2x.
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    const existing = await this.prisma.document.findUnique({
      where: { sha256 },
    });
    if (existing) {
      this.logger.log(`Upload deduplicado (sha256=${sha256.slice(0, 12)}…)`);
      return { document: existing, deduplicated: true };
    }

    const storageKey = `${sha256}/${file.originalname}`;
    await this.storage.put(storageKey, file.buffer, file.mimetype);

    let document: Document;
    try {
      document = await this.prisma.document.create({
        data: {
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          sha256,
          storageKey,
        },
      });
    } catch (error) {
      // Corrida entre dois uploads do mesmo arquivo: o segundo cai na unique
      // de sha256 (P2002) — devolve o registro que venceu, sem duplicar fila.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const winner = await this.prisma.document.findUnique({
          where: { sha256 },
        });
        if (winner) return { document: winner, deduplicated: true };
      }
      throw error;
    }

    const message: DocumentQueuedMessage = { documentId: document.id };
    await this.queue.publish(this.queueName, message);
    this.logger.log(`Documento ${document.id} enfileirado`);

    return { document, deduplicated: false };
  }

  async findById(id: string): Promise<DocumentWithExtraction> {
    const document = await this.prisma.document.findUnique({
      where: { id },
      include: { extraction: true },
    });
    if (!document) {
      throw new NotFoundException(`Documento ${id} não encontrado`);
    }
    return document;
  }
}
