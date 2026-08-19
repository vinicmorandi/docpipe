import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DemoLimitsService } from './demo-limits.service';

/**
 * Só o upload passa por aqui — é a única rota que gasta LLM. Consultas e
 * revisão seguem livres.
 *
 * Conta requisições, não sucessos: um upload que depois reprova no tipo/tamanho
 * já consumiu a vaga. É o comportamento normal de rate limit e evita ter que
 * desfazer a contagem no meio do pipeline.
 */
@Injectable()
export class UploadLimitsGuard implements CanActivate {
  constructor(private readonly demoLimits: DemoLimitsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    // req.ip respeita o trust proxy configurado no bootstrap; o fallback cobre
    // chamadas sem socket (testes).
    const ip = request.ip ?? request.socket?.remoteAddress ?? 'desconhecido';
    await this.demoLimits.assertCanUpload(ip);
    return true;
  }
}
