import { Inject, Injectable, Logger } from '@nestjs/common';
import { DocumentStatus, DocumentType } from '@prisma/client';
import { DocumentTypeValue } from '@app/contracts';
import { PrismaService } from '@app/prisma';
import { STORAGE_PORT, StoragePort } from '@app/storage';
import { ClassifierService } from './classifier.service';
import { ExtractorService } from './extractor.service';

const TYPE_TO_PRISMA: Record<DocumentTypeValue, DocumentType> = {
  receipt: DocumentType.RECEIPT,
  resume: DocumentType.RESUME,
  invoice: DocumentType.INVOICE,
  other: DocumentType.OTHER,
};

/**
 * Orquestra o pipeline de um documento:
 * baixa do storage → classifica → extrai (com retry) → persiste → DONE.
 * Qualquer falha vira status FAILED com o motivo gravado — nunca derruba o
 * worker nem devolve a mensagem pra fila em loop.
 */
@Injectable()
export class DocumentProcessorService {
  private readonly logger = new Logger(DocumentProcessorService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly classifier: ClassifierService,
    private readonly extractor: ExtractorService,
  ) {}

  async process(documentId: string): Promise<void> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
    });
    if (!document) {
      this.logger.warn(
        `Documento ${documentId} não existe — mensagem ignorada`,
      );
      return;
    }
    // Redelivery da fila é possível (ack perdido, worker reiniciado):
    // documento já processado não processa de novo.
    if (document.status === DocumentStatus.DONE) {
      this.logger.log(`Documento ${documentId} já está DONE — pulando`);
      return;
    }

    await this.prisma.document.update({
      where: { id: documentId },
      data: { status: DocumentStatus.PROCESSING, error: null },
    });

    try {
      const buffer = await this.storage.get(document.storageKey);
      const attachment = {
        buffer,
        mimeType: document.mimeType,
        fileName: document.fileName,
      };

      const classification = await this.classifier.classify(attachment);
      const prismaType = TYPE_TO_PRISMA[classification.type];

      if (!this.extractor.supports(classification.type)) {
        await this.fail(
          documentId,
          `Tipo "${classification.type}" ainda não suportado (etapa 2: apenas recibo/nota fiscal)`,
          prismaType,
        );
        return;
      }

      const extraction = await this.extractor.extract(
        classification.type,
        attachment,
      );

      const promptTokens =
        classification.usage.promptTokens + extraction.usage.promptTokens;
      const completionTokens =
        classification.usage.completionTokens +
        extraction.usage.completionTokens;

      await this.prisma.$transaction([
        this.prisma.extractionResult.create({
          data: {
            documentId,
            data: extraction.data as object,
            model: extraction.model,
            promptTokens,
            completionTokens,
            retries: extraction.retries,
          },
        }),
        this.prisma.document.update({
          where: { id: documentId },
          data: {
            status: DocumentStatus.DONE,
            type: prismaType,
            processedAt: new Date(),
          },
        }),
      ]);

      // Custo/observabilidade: tokens por documento no log (decisão nº 3;
      // endpoint /metrics agregado entra na etapa 3).
      this.logger.log(
        `Documento ${documentId} DONE — tipo=${classification.type} ` +
          `tokens(prompt=${promptTokens}, completion=${completionTokens}) ` +
          `retries=${extraction.retries}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.fail(documentId, message);
      this.logger.error(`Documento ${documentId} FAILED — ${message}`);
    }
  }

  private async fail(
    documentId: string,
    error: string,
    type?: DocumentType,
  ): Promise<void> {
    await this.prisma.document.update({
      where: { id: documentId },
      data: {
        status: DocumentStatus.FAILED,
        error,
        ...(type ? { type } : {}),
        processedAt: new Date(),
      },
    });
  }
}
