import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '@app/prisma';
import { DemoLimitsService } from './demo-limits.service';

const IP = '203.0.113.7';
const HOUR_MS = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 7, 15, 12, 0, 0);

const makeConfig = (values: Record<string, string> = {}) =>
  ({
    get: jest.fn((key: string, fallback: string) => values[key] ?? fallback),
  }) as unknown as ConfigService;

const makeService = (
  values: Record<string, string> = {},
  documentsToday = 0,
) => {
  const prisma = {
    document: { count: jest.fn().mockResolvedValue(documentsToday) },
  };
  const service = new DemoLimitsService(
    prisma as unknown as PrismaService,
    makeConfig(values),
  );
  return { service, prisma };
};

const statusOf = async (promise: Promise<unknown>): Promise<number> => {
  try {
    await promise;
    return 200;
  } catch (error) {
    return (error as { getStatus(): number }).getStatus();
  }
};

describe('DemoLimitsService', () => {
  it('sem env nenhuma: tudo liberado e sem tocar no banco', async () => {
    const { service, prisma } = makeService();

    await expect(service.assertCanUpload(IP)).resolves.toBeUndefined();
    expect(prisma.document.count).not.toHaveBeenCalled();
    expect(service.describe()).toEqual({
      uploadsEnabled: true,
      perIpPerHour: 0,
      maxPerDay: 0,
    });
  });

  it('kill switch desligado → 503 antes de qualquer contagem', async () => {
    const { service, prisma } = makeService({ DEMO_UPLOADS_ENABLED: 'false' });

    await expect(statusOf(service.assertCanUpload(IP))).resolves.toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    expect(prisma.document.count).not.toHaveBeenCalled();
  });

  it('limite por IP: libera até o teto e barra o seguinte com 429', async () => {
    const { service } = makeService({ DEMO_RATE_LIMIT_PER_IP_PER_HOUR: '3' });

    for (let i = 0; i < 3; i++) {
      await expect(
        service.assertCanUpload(IP, T0 + i),
      ).resolves.toBeUndefined();
    }

    await expect(statusOf(service.assertCanUpload(IP, T0 + 3))).resolves.toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
  });

  it('a janela por IP é deslizante: passada a hora, libera de novo', async () => {
    const { service } = makeService({ DEMO_RATE_LIMIT_PER_IP_PER_HOUR: '1' });

    await service.assertCanUpload(IP, T0);
    await expect(statusOf(service.assertCanUpload(IP, T0 + 1))).resolves.toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );

    await expect(
      service.assertCanUpload(IP, T0 + HOUR_MS + 1),
    ).resolves.toBeUndefined();
  });

  it('o teto de um IP não afeta outro', async () => {
    const { service } = makeService({ DEMO_RATE_LIMIT_PER_IP_PER_HOUR: '1' });

    await service.assertCanUpload(IP, T0);

    await expect(
      service.assertCanUpload('198.51.100.2', T0),
    ).resolves.toBeUndefined();
  });

  it('teto diário global batido → 429 mesmo com o IP zerado', async () => {
    const { service } = makeService({ DEMO_MAX_UPLOADS_PER_DAY: '50' }, 50);

    await expect(statusOf(service.assertCanUpload(IP, T0))).resolves.toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
  });

  it('abaixo do teto diário passa', async () => {
    const { service, prisma } = makeService(
      { DEMO_MAX_UPLOADS_PER_DAY: '50' },
      49,
    );

    await expect(service.assertCanUpload(IP, T0)).resolves.toBeUndefined();
    expect(prisma.document.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: expect.any(Date) } },
    });
  });

  it('IP barrado não chega a consultar o teto diário', async () => {
    const { service, prisma } = makeService(
      { DEMO_RATE_LIMIT_PER_IP_PER_HOUR: '1', DEMO_MAX_UPLOADS_PER_DAY: '50' },
      0,
    );

    await service.assertCanUpload(IP, T0);
    prisma.document.count.mockClear();
    await statusOf(service.assertCanUpload(IP, T0 + 1));

    expect(prisma.document.count).not.toHaveBeenCalled();
  });
});
