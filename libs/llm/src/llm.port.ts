import type { z } from 'zod';

/** Anexo enviado ao modelo junto do prompt (PDF ou imagem do documento). */
export interface LlmAttachment {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

export interface LlmStructuredRequest {
  system: string;
  user: string;
  attachment?: LlmAttachment;
  /** Schema Zod convertido para structured output (JSON Schema strict). */
  schema: z.ZodTypeAny;
  /** Nome do schema exigido pela API de structured outputs. */
  schemaName: string;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmStructuredResponse {
  /** JSON já parseado — a validação semântica (Zod) é do chamador. */
  content: unknown;
  usage: LlmUsage;
  /** Modelo que efetivamente respondeu (custo/observabilidade). */
  model: string;
}

/**
 * Contrato do provedor de LLM. Só saída estruturada — este projeto não parseia
 * texto solto (decisão de design nº 1 do README).
 */
export interface LlmPort {
  completeStructured(
    request: LlmStructuredRequest,
  ): Promise<LlmStructuredResponse>;
}

/** Token de injeção do NestJS para o provedor de LLM. */
export const LLM_PORT = Symbol('LLM_PORT');
