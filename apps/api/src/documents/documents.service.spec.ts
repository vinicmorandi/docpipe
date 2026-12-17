import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '@app/prisma';
import { QUEUE_PORT } from '@app/queue';
import { STORAGE_PORT } from '@app/storage';
import { DocumentsService } from './documents.service';

const makeFile = (content = 'conteudo-pdf'): Express.Multer.File =>
  ({
    originalname: 'nota.pdf',
    mimetype: 'application/pdf',
    size: content.length,
    buffer: Buffer.from(content),
  }) as Express.Multer.File;

const makeDocument = (overrides: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  fileName: 'nota.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 12,
  sha256: 'abc',
  storageKey: 'abc/nota.pdf',
  status: 'QUEUED',
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe('DocumentsService', () => {
  let service: DocumentsService;
  const prisma = {
    document: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    extractionResult: {
      update: jest.fn(),
    },
    review: {
      create: jest.fn(),
    },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const storage = { put: jest.fn(), get: jest.fn() };
  const queue = { publish: jest.fn(), consume: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        DocumentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: STORAGE_PORT, useValue: storage },
        { provide: QUEUE_PORT, useValue: queue },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('documents.process') },
        },
      ],
    }).compile();

    service = moduleRef.get(DocumentsService);
  });

  describe('upload', () => {
    it('armazena, persiste e enfileira um documento novo', async () => {
      const file = makeFile();
      const expectedSha = createHash('sha256')
        .update(file.buffer)
        .digest('hex');
      const created = makeDocument({ sha256: expectedSha });
      prisma.document.findUnique.mockResolvedValue(null);
      prisma.document.create.mockResolvedValue(created);

      const result = await service.upload(file);

      expect(result).toEqual({ document: created, deduplicated: false });
      expect(storage.put).toHaveBeenCalledWith(
        `${expectedSha}/nota.pdf`,
        file.buffer,
        'application/pdf',
      );
      expect(queue.publish).toHaveBeenCalledWith('documents.process', {
        documentId: created.id,
      });
    });

    it('deduplica pelo sha256 sem tocar storage nem fila', async () => {
      const existing = makeDocument();
      prisma.document.findUnique.mockResolvedValue(existing);

      const result = await service.upload(makeFile());

      expect(result).toEqual({ document: existing, deduplicated: true });
      expect(storage.put).not.toHaveBeenCalled();
      expect(prisma.document.create).not.toHaveBeenCalled();
      expect(queue.publish).not.toHaveBeenCalled();
    });

    it('reupload de documento FAILED reenfileira (retry de falha)', async () => {
      const failed = makeDocument({ status: 'FAILED', error: 'boom' });
      const requeued = { ...failed, status: 'QUEUED', error: null };
      prisma.document.findUnique.mockResolvedValue(failed);
      prisma.document.update.mockResolvedValue(requeued);

      const result = await service.upload(makeFile());

      expect(result).toEqual({ document: requeued, deduplicated: true });
      expect(prisma.document.update).toHaveBeenCalledWith({
        where: { id: failed.id },
        data: { status: 'QUEUED', error: null },
      });
      expect(queue.publish).toHaveBeenCalledWith('documents.process', {
        documentId: failed.id,
      });
      expect(storage.put).not.toHaveBeenCalled();
    });

    it('resolve corrida de uploads simultâneos (P2002) devolvendo o vencedor', async () => {
      const winner = makeDocument();
      prisma.document.findUnique
        .mockResolvedValueOnce(null) // checagem inicial: ainda não existe
        .mockResolvedValueOnce(winner); // após o P2002: o outro upload venceu
      prisma.document.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await service.upload(makeFile());

      expect(result).toEqual({ document: winner, deduplicated: true });
      expect(queue.publish).not.toHaveBeenCalled();
    });

    it('corrige filename mojibake do multer (latin-1 → UTF-8)', async () => {
      // "Currículo.pdf" como o multer entrega: bytes UTF-8 lidos como latin-1
      const mojibake = Buffer.from('Currículo.pdf', 'utf8').toString('latin1');
      const file = { ...makeFile(), originalname: mojibake };
      prisma.document.findUnique.mockResolvedValue(null);
      prisma.document.create.mockResolvedValue(makeDocument());

      await service.upload(file as Express.Multer.File);

      expect(prisma.document.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fileName: 'Currículo.pdf' }),
      });
    });

    it('não corrompe filename que já está correto (ASCII ou UTF-8)', async () => {
      const file = { ...makeFile(), originalname: 'Currículo.pdf' };
      prisma.document.findUnique.mockResolvedValue(null);
      prisma.document.create.mockResolvedValue(makeDocument());

      await service.upload(file as Express.Multer.File);

      expect(prisma.document.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ fileName: 'Currículo.pdf' }),
      });
    });

    it('propaga erros que não são P2002', async () => {
      prisma.document.findUnique.mockResolvedValue(null);
      prisma.document.create.mockRejectedValue(new Error('db caiu'));

      await expect(service.upload(makeFile())).rejects.toThrow('db caiu');
      expect(queue.publish).not.toHaveBeenCalled();
    });
  });

  describe('review', () => {
    const validCorrected = {
      merchantName: 'Padaria Corrigida',
      merchantTaxId: '12.345.678/0001-11',
      issuedAt: '2026-06-12',
      totalAmount: 23.5,
      currency: 'BRL',
      items: [],
    };
    const doneDoc = (extraction: unknown = { data: { merchantName: 'X' } }) =>
      makeDocument({
        status: 'DONE',
        type: 'RECEIPT',
        extraction,
      });

    beforeEach(() => {
      prisma.$transaction.mockResolvedValue([]);
    });

    it('valida contra o schema do tipo e grava original + corrigido', async () => {
      prisma.document.findUnique.mockResolvedValue(doneDoc());

      await service.review('doc-1', validCorrected);

      expect(prisma.review.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          originalData: { merchantName: 'X' },
          correctedData: validCorrected,
        }),
      });
      expect(prisma.extractionResult.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { data: validCorrected } }),
      );
      // Revisado → needsReview limpo
      expect(prisma.document.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { needsReview: false } }),
      );
    });

    it('422 quando os dados corrigidos reprovam no schema do tipo', async () => {
      prisma.document.findUnique.mockResolvedValue(doneDoc());

      await expect(
        service.review('doc-1', { ...validCorrected, issuedAt: '12/06/2026' }),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('409 quando o documento não tem extração concluída', async () => {
      prisma.document.findUnique.mockResolvedValue(
        makeDocument({ status: 'FAILED', type: null, extraction: null }),
      );

      await expect(service.review('doc-1', validCorrected)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('list', () => {
    it('lista mais recentes primeiro, com extração, clampando o limit', async () => {
      prisma.document.findMany.mockResolvedValue([makeDocument()]);

      await service.list(500);

      expect(prisma.document.findMany).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 100, // clamp do máximo
        include: { extraction: true },
      });
    });
  });

  describe('getFile', () => {
    it('lê o original do storage pela chave do upload', async () => {
      const doc = makeDocument();
      prisma.document.findUnique.mockResolvedValue(doc);
      storage.get.mockResolvedValue(Buffer.from('%PDF'));

      await expect(service.getFile(doc.id)).resolves.toEqual({
        body: Buffer.from('%PDF'),
        mimeType: 'application/pdf',
        fileName: 'nota.pdf',
      });
      expect(storage.get).toHaveBeenCalledWith('abc/nota.pdf');
    });

    it('lança 404 sem tocar o storage quando não existe', async () => {
      prisma.document.findUnique.mockResolvedValue(null);

      await expect(service.getFile('nope')).rejects.toThrow(NotFoundException);
      expect(storage.get).not.toHaveBeenCalled();
    });
  });

  describe('findById', () => {
    it('devolve o documento quando existe', async () => {
      const doc = makeDocument();
      prisma.document.findUnique.mockResolvedValue(doc);

      await expect(service.findById(doc.id)).resolves.toEqual(doc);
    });

    it('lança 404 quando não existe', async () => {
      prisma.document.findUnique.mockResolvedValue(null);

      await expect(service.findById('nope')).rejects.toThrow(NotFoundException);
    });
  });
});
