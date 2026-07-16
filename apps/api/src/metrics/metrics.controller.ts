import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Metrics, MetricsService } from './metrics.service';

@ApiTags('metrics')
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get()
  @ApiOperation({
    summary: 'Contagens, tokens e custo estimado',
    description:
      'Documentos por status/tipo, needs_review pendentes, tokens totais e ' +
      'custo estimado em USD (preços por 1M configuráveis via env).',
  })
  @ApiOkResponse({
    schema: {
      example: {
        documents: {
          total: 12,
          byStatus: { DONE: 10, FAILED: 2 },
          byType: { RECEIPT: 6, RESUME: 3, INVOICE: 3 },
          needsReview: 1,
        },
        tokens: { prompt: 84210, completion: 9310 },
        estimatedCostUsd: 0.018218,
      },
    },
  })
  collect(): Promise<Metrics> {
    return this.metricsService.collect();
  }
}
