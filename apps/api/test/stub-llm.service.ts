import { Injectable } from '@nestjs/common';
import type {
  LlmPort,
  LlmStructuredRequest,
  LlmStructuredResponse,
} from '@app/llm';

/**
 * LLM determinístico para o E2E: responde pelo NOME do arquivo enviado, não
 * pelo conteúdo. É o único ponto falso do teste — Postgres, RabbitMQ e MinIO
 * são os de verdade, e é justamente por o LLM estar atrás de uma porta que dá
 * pra trocar só ele e rodar o pipeline inteiro no CI sem gastar chave.
 */
@Injectable()
export class StubLlmService implements LlmPort {
  completeStructured(
    request: LlmStructuredRequest,
  ): Promise<LlmStructuredResponse> {
    const fileName = request.attachment?.fileName ?? '';
    const usage = { promptTokens: 100, completionTokens: 20 };
    const model = 'stub-llm';

    if (request.schemaName === 'document_classification') {
      return Promise.resolve({
        content: { type: this.classify(fileName) },
        usage,
        model,
      });
    }

    return Promise.resolve({
      content: {
        data: {
          merchantName: 'Padaria do Zé',
          merchantTaxId: '12.345.678/0001-90',
          issuedAt: '2026-08-15',
          totalAmount: 42.5,
          currency: 'BRL',
          items: [
            {
              description: 'Pão francês',
              quantity: 10,
              unitPrice: 1.25,
              amount: 12.5,
            },
            {
              description: 'Café coado',
              quantity: 2,
              unitPrice: 15,
              amount: 30,
            },
          ],
        },
        confidences: this.confidences(fileName),
      },
      usage,
      model,
    });
  }

  private classify(fileName: string): string {
    if (fileName.includes('outro')) return 'other';
    return 'receipt';
  }

  private confidences(fileName: string): Record<string, number> {
    const high = {
      merchantName: 0.98,
      merchantTaxId: 0.95,
      issuedAt: 0.97,
      totalAmount: 0.99,
      currency: 0.96,
      items: 0.93,
    };
    if (!fileName.includes('ilegivel')) return high;
    // Abaixo do CONFIDENCE_THRESHOLD (0.7) → precisa de revisão humana.
    return { ...high, merchantTaxId: 0.31 };
  }
}
