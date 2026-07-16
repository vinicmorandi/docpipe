import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { DocumentTypeValue, extractionSpecs } from '@app/contracts';
import { LLM_PORT, LlmAttachment, LlmPort, LlmUsage } from '@app/llm';

/** Instruções específicas por tipo (os schemas vêm do registry compartilhado). */
const TYPE_INSTRUCTIONS: Partial<Record<DocumentTypeValue, string>> = {
  receipt: `Extract the structured data from the attached receipt / fiscal document.
- issuedAt must be an ISO date (YYYY-MM-DD).
- currency must be an ISO 4217 code (e.g. BRL, USD); infer from context (R$ → BRL).
- items: one entry per line item; empty array if the document has no itemization.`,
  resume: `Extract the structured data from the attached resume/CV.
- experience dates as YYYY-MM (or YYYY if only the year is stated); endDate null for current jobs.
- skills: individual skills as listed, no rewording.`,
  invoice: `Extract the structured data from the attached bill/invoice to be paid.
- issuedAt and dueDate must be ISO dates (YYYY-MM-DD).
- currency must be an ISO 4217 code (e.g. BRL); infer from context (R$ → BRL).
- referencePeriod as YYYY-MM when the bill states a reference month.
- digitableLine: the numeric payment line (linha digitável) if present, digits and dots/spaces as printed.`,
};

const SYSTEM_PROMPT = `You are a precise data extraction engine for documents.
Extract only what is actually written in the document. Never invent or infer
values beyond simple normalization (dates to ISO, currency to ISO 4217).
Use null for any field not present in the document.
For each top-level field, also report a confidence between 0 and 1:
1 = clearly and unambiguously present; lower it when the value is hard to read,
ambiguous, partially inferred, or missing (use 0 when you returned null).`;

const MAX_ATTEMPTS = 2; // 1 tentativa + 1 retry com feedback do erro de validação

export interface ExtractorOutput {
  data: unknown;
  /** Confidence (0–1) por atributo de topo. */
  confidences: Record<string, number>;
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
    return type in extractionSpecs;
  }

  /**
   * Extrai e valida com Zod. Se o JSON reprovar, reenvia uma vez com o erro
   * de validação no prompt; reprovando de novo, o documento vira FAILED.
   */
  async extract(
    type: DocumentTypeValue,
    attachment: LlmAttachment,
  ): Promise<ExtractorOutput> {
    const spec = extractionSpecs[type];
    const instructions = TYPE_INSTRUCTIONS[type];
    if (!spec || !instructions) throw new UnsupportedDocumentTypeError(type);

    const llmSchema = z.object({
      data: spec.llmDataSchema,
      confidences: spec.confidencesSchema,
    });
    const validationSchema = z.object({
      data: spec.validationDataSchema,
      confidences: spec.confidencesSchema,
    });

    const usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
    let feedback = '';
    let model = '';

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const response = await this.llm.completeStructured({
        system: SYSTEM_PROMPT,
        user: instructions + feedback,
        attachment,
        schema: llmSchema,
        schemaName: spec.schemaName,
      });
      usage.promptTokens += response.usage.promptTokens;
      usage.completionTokens += response.usage.completionTokens;
      model = response.model;

      const parsed = validationSchema.safeParse(response.content);
      if (parsed.success) {
        const { data, confidences } = parsed.data as {
          data: unknown;
          confidences: Record<string, number>;
        };
        return { data, confidences, usage, model, retries: attempt - 1 };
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
