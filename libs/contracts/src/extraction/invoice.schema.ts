import { z } from 'zod';

/** Fatura / conta a pagar — ver receipt.schema.ts para a convenção LlmSchema × ExtractionSchema. */
export const invoiceLlmSchema = z.object({
  /** Emissor da cobrança (concessionária, operadora, etc.). */
  issuerName: z.string().nullable(),
  issuerTaxId: z.string().nullable(),
  /** Nome do cliente/sacado. */
  customerName: z.string().nullable(),
  /** Período de referência (ex.: "2026-06"), quando aplicável. */
  referencePeriod: z.string().nullable(),
  issuedAt: z.string().nullable(),
  dueDate: z.string().nullable(),
  totalAmount: z.number().nullable(),
  currency: z.string().nullable(),
  /** Linha digitável / código de barras, quando presente. */
  digitableLine: z.string().nullable(),
});

export const invoiceExtractionSchema = invoiceLlmSchema.extend({
  issuedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'data deve ser YYYY-MM-DD')
    .nullable(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'data deve ser YYYY-MM-DD')
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'moeda deve ser código ISO 4217 (ex.: BRL)')
    .nullable(),
});

export const invoiceConfidencesSchema = z.object({
  issuerName: z.number(),
  issuerTaxId: z.number(),
  customerName: z.number(),
  referencePeriod: z.number(),
  issuedAt: z.number(),
  dueDate: z.number(),
  totalAmount: z.number(),
  currency: z.number(),
  digitableLine: z.number(),
});

export type InvoiceExtraction = z.infer<typeof invoiceExtractionSchema>;
