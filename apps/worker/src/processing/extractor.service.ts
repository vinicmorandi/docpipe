import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { DocumentTypeValue, extractionSpecs } from '@app/contracts';
import { LLM_PORT, LlmAttachment, LlmPort, LlmUsage } from '@app/llm';
import {
  EXTRACTION_SYSTEM_PROMPT,
  TYPE_INSTRUCTIONS,
  validationFeedback,
} from './prompts';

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
        system: EXTRACTION_SYSTEM_PROMPT,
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
      feedback = validationFeedback(response.content, issues);
    }

    throw new Error(
      `Extração reprovou na validação após ${MAX_ATTEMPTS} tentativas`,
    );
  }
}
