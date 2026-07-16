import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@app/prisma';

export interface Metrics {
  documents: {
    total: number;
    byStatus: Record<string, number>;
    byType: Record<string, number>;
    needsReview: number;
  };
  tokens: { prompt: number; completion: number };
  /** Estimativa em USD a partir dos preços por 1M de tokens configurados. */
  estimatedCostUsd: number;
}

@Injectable()
export class MetricsService {
  private readonly promptCostPer1M: number;
  private readonly completionCostPer1M: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    // Defaults do gpt-4o-mini; ajuste no .env se trocar de modelo.
    this.promptCostPer1M = parseFloat(
      config.get<string>('LLM_PROMPT_COST_PER_1M', '0.15'),
    );
    this.completionCostPer1M = parseFloat(
      config.get<string>('LLM_COMPLETION_COST_PER_1M', '0.60'),
    );
  }

  async collect(): Promise<Metrics> {
    const [total, byStatus, byType, needsReview, tokenSums] = await Promise.all(
      [
        this.prisma.document.count(),
        this.prisma.document.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.document.groupBy({ by: ['type'], _count: { _all: true } }),
        this.prisma.document.count({ where: { needsReview: true } }),
        this.prisma.extractionResult.aggregate({
          _sum: { promptTokens: true, completionTokens: true },
        }),
      ],
    );

    const prompt = tokenSums._sum.promptTokens ?? 0;
    const completion = tokenSums._sum.completionTokens ?? 0;
    const estimatedCostUsd =
      (prompt / 1_000_000) * this.promptCostPer1M +
      (completion / 1_000_000) * this.completionCostPer1M;

    return {
      documents: {
        total,
        byStatus: Object.fromEntries(
          byStatus.map((row) => [row.status, row._count._all]),
        ),
        byType: Object.fromEntries(
          byType
            .filter((row) => row.type !== null)
            .map((row) => [row.type as string, row._count._all]),
        ),
        needsReview,
      },
      tokens: { prompt, completion },
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    };
  }
}
