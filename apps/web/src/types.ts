// Espelho dos DTOs da API (apps/api/src/documents/dto).

export type DocumentStatus = 'QUEUED' | 'PROCESSING' | 'DONE' | 'FAILED';
export type DocumentType = 'RECEIPT' | 'RESUME' | 'INVOICE' | 'OTHER';

export interface Extraction {
  data: Record<string, unknown>;
  confidences: Record<string, number> | null;
  model: string;
  promptTokens: number;
  completionTokens: number;
  retries: number;
}

export interface DocumentResponse {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  status: DocumentStatus;
  type: DocumentType | null;
  error: string | null;
  needsReview: boolean;
  extraction?: Extraction | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Só na resposta do upload. */
  deduplicated?: boolean;
}

/** Issue de validação Zod devolvido pela API (400/422). */
export interface ZodIssueLite {
  path: (string | number)[];
  message: string;
}

export interface Metrics {
  documents: {
    total: number;
    byStatus: Partial<Record<DocumentStatus, number>>;
    byType: Partial<Record<DocumentType, number>>;
    needsReview: number;
  };
  tokens: { prompt: number; completion: number };
  estimatedCostUsd: number;
  /** messages = null quando o broker está inacessível. */
  deadLetter: { queue: string; messages: number | null };
}
