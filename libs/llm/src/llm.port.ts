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

/** Provedor de LLM. Só saída estruturada — nada de parsear texto solto. */
export interface LlmPort {
  completeStructured(
    request: LlmStructuredRequest,
  ): Promise<LlmStructuredResponse>;
}

export const LLM_PORT = Symbol('LLM_PORT');
