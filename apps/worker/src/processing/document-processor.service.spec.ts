import { ConfigService } from '@nestjs/config';
import { DocumentStatus, DocumentType } from '@prisma/client';
import type { PrismaService } from '@app/prisma';
import type { StoragePort } from '@app/storage';
import { ClassifierService } from './classifier.service';
import { DocumentProcessorService } from './document-processor.service';
import { ExtractorService } from './extractor.service';

const DOC_ID = '11111111-1111-4111-8111-111111111111';

const makeDocument = (overrides: Record<string, unknown> = {}) => ({
  id: DOC_ID,
  fileName: 'nota.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100,
  sha256: 'abc',
  storageKey: 'abc/nota.pdf',
  status: DocumentStatus.QUEUED,
  ...overrides,
});

describe('DocumentProcessorService', () => {
  let prisma: {
    document: { findUnique: jest.Mock; update: jest.Mock };
    extractionResult: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  let storage: { get: jest.Mock; put: jest.Mock };
  let classifier: { classify: jest.Mock };
  let extractor: { supports: jest.Mock; extract: jest.Mock };
  let service: DocumentProcessorService;

  beforeEach(() => {
    prisma = {
      document: { findUnique: jest.fn(), update: jest.fn() },
      extractionResult: { create: jest.fn() },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    storage = {
      get: jest.fn().mockResolvedValue(Buffer.from('pdf')),
      put: jest.fn(),
    };
    classifier = { classify: jest.fn() };
    extractor = { supports: jest.fn(), extract: jest.fn() };
    service = new DocumentProcessorService(
      prisma as unknown as PrismaService,
      storage as unknown as StoragePort,
      classifier as unknown as ClassifierService,
      extractor as unknown as ExtractorService,
      { get: jest.fn().mockReturnValue('0.7') } as unknown as ConfigService,
    );
  });

  const lastUpdateData = () =>
    prisma.document.update.mock.calls.at(-1)?.[0]?.data;

  it('caminho feliz: PROCESSING → classifica → extrai → DONE com tokens somados', async () => {
    prisma.document.findUnique.mockResolvedValue(makeDocument());
    classifier.classify.mockResolvedValue({
      type: 'receipt',
      usage: { promptTokens: 10, completionTokens: 5 },
      model: 'gpt-test',
    });
    extractor.supports.mockReturnValue(true);
    extractor.extract.mockResolvedValue({
      data: { merchantName: 'Zé' },
      confidences: { merchantName: 0.95, totalAmount: 0.9 },
      usage: { promptTokens: 90, completionTokens: 45 },
      model: 'gpt-test',
      retries: 0,
    });

    await service.process(DOC_ID);

    // Primeiro update: PROCESSING
    expect(prisma.document.update.mock.calls[0][0].data.status).toBe(
      DocumentStatus.PROCESSING,
    );
    // Transação: ExtractionResult com tokens somados + Document DONE
    expect(prisma.extractionResult.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        documentId: DOC_ID,
        promptTokens: 100,
        completionTokens: 50,
        retries: 0,
      }),
    });
    // Confidences todas acima do limiar → não pede revisão
    expect(lastUpdateData().needsReview).toBe(false);
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('confidence abaixo do limiar → DONE com needsReview=true', async () => {
    prisma.document.findUnique.mockResolvedValue(makeDocument());
    classifier.classify.mockResolvedValue({
      type: 'receipt',
      usage: { promptTokens: 10, completionTokens: 5 },
      model: 'gpt-test',
    });
    extractor.supports.mockReturnValue(true);
    extractor.extract.mockResolvedValue({
      data: { merchantName: 'Zé', merchantTaxId: null },
      confidences: { merchantName: 0.95, merchantTaxId: 0.2 },
      usage: { promptTokens: 90, completionTokens: 45 },
      model: 'gpt-test',
      retries: 0,
    });

    await service.process(DOC_ID);

    const data = lastUpdateData();
    expect(data.status).toBe(DocumentStatus.DONE);
    expect(data.needsReview).toBe(true);
  });

  it('tipo sem extração ("other") → FAILED com erro explicativo e type gravado', async () => {
    prisma.document.findUnique.mockResolvedValue(makeDocument());
    classifier.classify.mockResolvedValue({
      type: 'other',
      usage: { promptTokens: 10, completionTokens: 5 },
      model: 'gpt-test',
    });
    extractor.supports.mockReturnValue(false);

    await service.process(DOC_ID);

    const data = lastUpdateData();
    expect(data.status).toBe(DocumentStatus.FAILED);
    expect(data.type).toBe(DocumentType.OTHER);
    expect(data.error).toContain('não suportado');
    expect(extractor.extract).not.toHaveBeenCalled();
  });

  it('erro no pipeline (ex.: LLM indisponível) → FAILED com o motivo, sem lançar', async () => {
    prisma.document.findUnique.mockResolvedValue(makeDocument());
    classifier.classify.mockRejectedValue(
      new Error('OPENAI_API_KEY não configurada'),
    );

    await expect(service.process(DOC_ID)).resolves.toBeUndefined();

    const data = lastUpdateData();
    expect(data.status).toBe(DocumentStatus.FAILED);
    expect(data.error).toContain('OPENAI_API_KEY');
  });

  it('documento já DONE → não reprocessa (redelivery idempotente)', async () => {
    prisma.document.findUnique.mockResolvedValue(
      makeDocument({ status: DocumentStatus.DONE }),
    );

    await service.process(DOC_ID);

    expect(prisma.document.update).not.toHaveBeenCalled();
    expect(classifier.classify).not.toHaveBeenCalled();
  });

  it('documento inexistente → ignora a mensagem', async () => {
    prisma.document.findUnique.mockResolvedValue(null);

    await service.process(DOC_ID);

    expect(prisma.document.update).not.toHaveBeenCalled();
  });
});
