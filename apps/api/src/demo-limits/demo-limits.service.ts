import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@app/prisma';

const HOUR_MS = 60 * 60 * 1000;
/** Acima disso a janela por IP é varrida inteira em vez de só a chave do pedido. */
const SWEEP_THRESHOLD = 1000;

export interface DemoLimits {
  uploadsEnabled: boolean;
  perIpPerHour: number;
  maxPerDay: number;
}

/**
 * Guardrails da demo pública: a API é aberta e cada upload gasta tokens da
 * chave da OpenAI do dono do projeto. Todos os limites são desligados por
 * padrão (0 = ilimitado) — quem liga é o ambiente do deploy, para que rodar
 * local, o eval e o CI não esbarrem em teto nenhum.
 *
 * A janela por IP é in-memory de propósito: uma instância só. Num deploy com
 * réplicas isto vira Redis — mas aí o projeto já teria passado de "demo".
 */
@Injectable()
export class DemoLimitsService {
  private readonly logger = new Logger(DemoLimitsService.name);
  private readonly limits: DemoLimits;
  private readonly hitsByIp = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.limits = {
      uploadsEnabled:
        config.get<string>('DEMO_UPLOADS_ENABLED', 'true') !== 'false',
      perIpPerHour: parseInt(
        config.get<string>('DEMO_RATE_LIMIT_PER_IP_PER_HOUR', '0'),
        10,
      ),
      maxPerDay: parseInt(
        config.get<string>('DEMO_MAX_UPLOADS_PER_DAY', '0'),
        10,
      ),
    };
  }

  describe(): DemoLimits {
    return { ...this.limits };
  }

  /** Lança 503 (desligado) ou 429 (teto batido). Silêncio = pode subir. */
  async assertCanUpload(ip: string, now = Date.now()): Promise<void> {
    if (!this.limits.uploadsEnabled) {
      throw new ServiceUnavailableException(
        'Uploads temporariamente desativados nesta demo.',
      );
    }

    // Ordem importa: a janela por IP é memória (grátis), o teto diário é uma
    // query. Barrar o abuso repetido antes de tocar no banco.
    this.assertWithinIpWindow(ip, now);
    await this.assertWithinDailyCap();
  }

  private assertWithinIpWindow(ip: string, now: number): void {
    const limit = this.limits.perIpPerHour;
    if (limit <= 0) return;

    if (this.hitsByIp.size > SWEEP_THRESHOLD) this.sweep(now);

    const cutoff = now - HOUR_MS;
    const recent = (this.hitsByIp.get(ip) ?? []).filter((at) => at > cutoff);

    if (recent.length >= limit) {
      const oldest = recent[0];
      const retryAfterSec = Math.ceil((oldest + HOUR_MS - now) / 1000);
      this.hitsByIp.set(ip, recent);
      throw new HttpException(
        `Limite de ${limit} uploads por hora atingido. Tente de novo em ${retryAfterSec}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hitsByIp.set(ip, recent);
  }

  private async assertWithinDailyCap(): Promise<void> {
    const limit = this.limits.maxPerDay;
    if (limit <= 0) return;

    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const today = await this.prisma.document.count({
      where: { createdAt: { gte: startOfDay } },
    });

    if (today >= limit) {
      this.logger.warn(`Teto diário de ${limit} documentos atingido`);
      throw new HttpException(
        `Teto diário de ${limit} documentos desta demo atingido. Volte amanhã ` +
          'ou rode o projeto localmente — o repositório sobe com um comando.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Descarta IPs cuja janela já expirou por inteiro. */
  private sweep(now: number): void {
    const cutoff = now - HOUR_MS;
    for (const [ip, hits] of this.hitsByIp) {
      const recent = hits.filter((at) => at > cutoff);
      if (recent.length === 0) this.hitsByIp.delete(ip);
      else this.hitsByIp.set(ip, recent);
    }
  }
}
