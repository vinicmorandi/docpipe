import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  Document,
  DocumentStatus,
  ExtractionResult,
} from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '@app/prisma';
import { QUEUE_PORT, QueuePort } from '@app/queue';
import { STORAGE_PORT, StoragePort } from '@app/storage';
import {
  DocumentQueuedMessage,
  DocumentTypeValue,
  extractionSpecs,
} from '@app/contracts';

export interface UploadResult {
  document: Document;
  /** true quando o mesmo conteúdo (sha256) já tinha sido enviado antes. */
  deduplicated: boolean;
}

export type DocumentWithExtraction = Document & {
  extraction: ExtractionResult | null;
};

/**
 * O multer decodifica o filename do multipart como latin-1, então acentos
 * chegam mojibake ("CurrÃ­culo"). Reinterpretar os bytes como UTF-8 corrige;
 * se o resultado tiver U+FFFD é porque o nome já estava correto — mantém.
 */
export function decodeOriginalName(name: string): string {
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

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
    const fileName = decodeOriginalName(file.originalname);
    // Idempotência: hash do conteúdo como chave — mesmo doc não processa 2x.
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    const existing = await this.prisma.document.findUnique({
      where: { sha256 },
    });
    if (existing) {
      // Doc FAILED reenviado = pedido de retry: reenfileira em vez de devolver
      // a falha antiga (sem isso, uma falha seria permanente).
      if (existing.status === DocumentStatus.FAILED) {
        const requeued = await this.prisma.document.update({
          where: { id: existing.id },
          data: { status: DocumentStatus.QUEUED, error: null },
        });
        const message: DocumentQueuedMessage = { documentId: requeued.id };
        await this.queue.publish(this.queueName, message);
        this.logger.log(`Documento ${requeued.id} reenfileirado após falha`);
        return { document: requeued, deduplicated: true };
      }
      this.logger.log(`Upload deduplicado (sha256=${sha256.slice(0, 12)}…)`);
      return { document: existing, deduplicated: true };
    }

    const storageKey = `${sha256}/${fileName}`;
    await this.storage.put(storageKey, file.buffer, file.mimetype);

    let document: Document;
    try {
      document = await this.prisma.document.create({
        data: {
          fileName,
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

  /** Histórico: mais recentes primeiro, com a extração junto. */
  async list(limit: number): Promise<DocumentWithExtraction[]> {
    const take = Math.min(Math.max(limit, 1), 100);
    return this.prisma.document.findMany({
      orderBy: { createdAt: 'desc' },
      take,
      include: { extraction: true },
    });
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

  /**
   * O arquivo original, para a mesa de revisão mostrar o documento ao lado
   * dos campos extraídos. Lê do storage pela chave gravada no upload.
   */
  async getFile(
    id: string,
  ): Promise<{ body: Buffer; mimeType: string; fileName: string }> {
    const document = await this.prisma.document.findUnique({ where: { id } });
    if (!document) {
      throw new NotFoundException(`Documento ${id} não encontrado`);
    }
    const body = await this.storage.get(document.storageKey);
    return { body, mimeType: document.mimeType, fileName: document.fileName };
  }

  /**
   * Correção humana: valida contra o mesmo schema Zod da extração, guarda o
   * par original/corrigido e limpa o needs_review.
   */
  async review(id: string, corrected: Record<string, unknown>) {
    const document = await this.findById(id);
    if (!document.extraction || !document.type) {
      throw new ConflictException(
        'Documento sem extração concluída — nada para revisar',
      );
    }

    const typeValue = document.type.toLowerCase() as DocumentTypeValue;
    const spec = extractionSpecs[typeValue];
    if (!spec) {
      throw new ConflictException(
        `Tipo "${typeValue}" sem schema de extração — nada para revisar`,
      );
    }

    const parsed = spec.validationDataSchema.safeParse(corrected);
    if (!parsed.success) {
      throw new UnprocessableEntityException({
        message: 'Dados corrigidos reprovaram no schema do tipo',
        issues: parsed.error.issues,
      });
    }

    const validated = parsed.data as object;
    await this.prisma.$transaction([
      this.prisma.review.create({
        data: {
          documentId: id,
          originalData: document.extraction.data as object,
          correctedData: validated,
        },
      }),
      this.prisma.extractionResult.update({
        where: { documentId: id },
        data: { data: validated },
      }),
      this.prisma.document.update({
        where: { id },
        data: { needsReview: false },
      }),
    ]);

    this.logger.log(`Documento ${id} revisado (tipo=${typeValue})`);
    return this.findById(id);
  }
}
