import { Inject, Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import { DocumentTypeValue, receiptExtractionSchema } from '@app/contracts';
import { LLM_PORT, LlmAttachment, LlmPort, LlmUsage } from '@app/llm';

interface ExtractionSpec {
  schemaName: string;
  schema: z.ZodTypeAny;
  instructions: string;
}

/**
 * Registro dos tipos com extração implementada. Etapa 3 adiciona resume e
 * invoice — é só acrescentar a entrada com schema + instruções.
 */
const EXTRACTION_SPECS: Partial<Record<DocumentTypeValue, ExtractionSpec>> = {
  receipt: {
    schemaName: 'receipt_extraction',
    schema: receiptExtractionSchema,
    instructions: `Extract the structured data from the attached receipt / fiscal document.
- issuedAt must be an ISO date (YYYY-MM-DD).
- currency must be an ISO 4217 code (e.g. BRL, USD); infer from context (R$ → BRL).
- Use null for any field not present in the document — never invent values.
- items: one entry per line item; empty array if the document has no itemization.`,
  },
};

const SYSTEM_PROMPT = `You are a precise data extraction engine for documents.
Extract only what is actually written in the document. Never invent or infer
values beyond simple normalization (dates to ISO, currency to ISO 4217).`;

const MAX_ATTEMPTS = 2; // 1 tentativa + 1 retry com feedback do erro de validação

export interface ExtractorOutput {
  data: unknown;
  usage: LlmUsage;
  model: string;
  retries: number;
}

export class UnsupportedDocumentTypeError extends Error {
  constructor(type: DocumentTypeValue) {
    super(`Extração para o tipo "${type}" ainda não é suportada`);
  }
}

@Injectable()
export class ExtractorService {
  private readonly logger = new Logger(ExtractorService.name);

  constructor(@Inject(LLM_PORT) private readonly llm: LlmPort) {}

  supports(type: DocumentTypeValue): boolean {
    return type in EXTRACTION_SPECS;
  }

  /**
   * Extrai e valida com Zod. Se o JSON reprovar, reenvia UMA vez com o erro
   * de validação no prompt (decisão de design nº 1); reprovou de novo → erro
   * e o documento vira FAILED.
   */
  async extract(
    type: DocumentTypeValue,
    attachment: LlmAttachment,
  ): Promise<ExtractorOutput> {
    const spec = EXTRACTION_SPECS[type];
    if (!spec) throw new UnsupportedDocumentTypeError(type);

    const usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
    let feedback = '';
    let model = '';

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const response = await this.llm.completeStructured({
        system: SYSTEM_PROMPT,
        user: spec.instructions + feedback,
        attachment,
        schema: spec.schema,
        schemaName: spec.schemaName,
      });
      usage.promptTokens += response.usage.promptTokens;
      usage.completionTokens += response.usage.completionTokens;
      model = response.model;

      const parsed = spec.schema.safeParse(response.content);
      if (parsed.success) {
        return { data: parsed.data, usage, model, retries: attempt - 1 };
      }

      const issues = JSON.stringify(parsed.error.issues);
      this.logger.warn(
        `Validação reprovou (tentativa ${attempt}/${MAX_ATTEMPTS}): ${issues}`,
      );
      feedback = `\n\nYour previous answer failed validation.
Previous answer: ${JSON.stringify(response.content)}
Validation errors: ${issues}
Fix these errors and answer again following the schema exactly.`;
    }

    throw new Error(
      `Extração reprovou na validação após ${MAX_ATTEMPTS} tentativas`,
    );
  }
}
