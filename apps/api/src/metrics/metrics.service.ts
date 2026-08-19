import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@app/prisma';
import { deadLetterQueueOf, QUEUE_PORT, QueuePort } from '@app/queue';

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
  /** Fila terminal: mensagens que esgotaram as tentativas. null = broker fora. */
  deadLetter: { queue: string; messages: number | null };
}

@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);
  private readonly promptCostPer1M: number;
  private readonly completionCostPer1M: number;
  private readonly dlqName: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(QUEUE_PORT) private readonly queue: QueuePort,
    config: ConfigService,
  ) {
    this.dlqName = deadLetterQueueOf(
      config.get<string>('QUEUE_DOCUMENTS', 'documents.process'),
    );
    // Defaults do gpt-4o-mini; ajuste no .env se trocar de modelo.
    this.promptCostPer1M = parseFloat(
      config.get<string>('LLM_PROMPT_COST_PER_1M', '0.15'),
    );
    this.completionCostPer1M = parseFloat(
      config.get<string>('LLM_COMPLETION_COST_PER_1M', '0.60'),
    );
  }

  /** Uma DLQ inacessível não pode derrubar o /metrics — vira null e segue. */
  private async deadLetterDepth(): Promise<number | null> {
    try {
      return await this.queue.depth(this.dlqName);
    } catch (error) {
      this.logger.warn(
        `Não foi possível ler a profundidade de ${this.dlqName}: ` +
          (error instanceof Error ? error.message : String(error)),
      );
      return null;
    }
  }

  async collect(): Promise<Metrics> {
    const [total, byStatus, byType, needsReview, tokenSums, dlqMessages] =
      await Promise.all([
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
        this.deadLetterDepth(),
      ]);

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
      deadLetter: { queue: this.dlqName, messages: dlqMessages },
    };
  }
}
