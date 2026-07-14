import { NotFoundException } from '@nestjs/common';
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
      create: jest.fn(),
    },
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

    it('propaga erros que não são P2002', async () => {
      prisma.document.findUnique.mockResolvedValue(null);
      prisma.document.create.mockRejectedValue(new Error('db caiu'));

      await expect(service.upload(makeFile())).rejects.toThrow('db caiu');
      expect(queue.publish).not.toHaveBeenCalled();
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
