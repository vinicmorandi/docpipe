import type { z } from 'zod';
import { DocumentTypeValue } from '../classification';
import {
  invoiceConfidencesSchema,
  invoiceExtractionSchema,
  invoiceLlmSchema,
} from './invoice.schema';
import {
  receiptConfidencesSchema,
  receiptExtractionSchema,
  receiptLlmSchema,
} from './receipt.schema';
import {
  resumeConfidencesSchema,
  resumeExtractionSchema,
  resumeLlmSchema,
} from './resume.schema';

export interface ExtractionTypeSpec {
  /** Nome do schema exigido pela API de structured outputs. */
  schemaName: string;
  /** Enviado ao LLM como response_format (sem regex — strict-friendly). */
  llmDataSchema: z.ZodTypeAny;
  /** Validação semântica do nosso lado — reprova → retry com feedback. */
  validationDataSchema: z.ZodTypeAny;
  /** Confidence (0–1) por atributo de topo. */
  confidencesSchema: z.ZodTypeAny;
}

/**
 * Registro único dos tipos com extração implementada — usado pelo worker
 * (extração) e pela API (validação da correção humana na review).
 */
export const extractionSpecs: Partial<
  Record<DocumentTypeValue, ExtractionTypeSpec>
> = {
  receipt: {
    schemaName: 'receipt_extraction',
    llmDataSchema: receiptLlmSchema,
    validationDataSchema: receiptExtractionSchema,
    confidencesSchema: receiptConfidencesSchema,
  },
  resume: {
    schemaName: 'resume_extraction',
    llmDataSchema: resumeLlmSchema,
    validationDataSchema: resumeExtractionSchema,
    confidencesSchema: resumeConfidencesSchema,
  },
  invoice: {
    schemaName: 'invoice_extraction',
    llmDataSchema: invoiceLlmSchema,
    validationDataSchema: invoiceExtractionSchema,
    confidencesSchema: invoiceConfidencesSchema,
  },
};
