import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  DemoLimits,
  DemoLimitsService,
} from '../demo-limits/demo-limits.service';

interface HealthResponse {
  status: string;
  service: string;
  /** Limites em vigor (0 = ilimitado) — o front avisa antes de o upload falhar. */
  limits: DemoLimits;
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly demoLimits: DemoLimitsService) {}

  @Get()
  @ApiOperation({ summary: 'Liveness check e limites da demo em vigor' })
  check(): HealthResponse {
    return {
      status: 'ok',
      service: 'docpipe-api',
      limits: this.demoLimits.describe(),
    };
  }
}
