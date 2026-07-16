import { z } from 'zod';

/**
 * Recibo / nota fiscal — cada tipo tem DOIS schemas:
 *
 * - `LlmSchema`: vai como structured output (JSON Schema strict). Sem regex/
 *   formatos — o modo strict da API tem suporte irregular a essas keywords, e
 *   campos ausentes são `nullable()` (não `optional()`, que o strict proíbe).
 * - `ExtractionSchema`: validação semântica no nosso lado (datas ISO, moeda
 *   ISO 4217). É a reprovação AQUI que dispara o retry com feedback.
 */
export const receiptLlmSchema = z.object({
  /** Nome do estabelecimento emissor. */
  merchantName: z.string().nullable(),
  /** CNPJ/CPF (ou equivalente) do emissor, como aparece no documento. */
  merchantTaxId: z.string().nullable(),
  /** Data de emissão. */
  issuedAt: z.string().nullable(),
  /** Valor total do documento. */
  totalAmount: z.number().nullable(),
  /** Moeda. */
  currency: z.string().nullable(),
  /** Itens/linhas do documento (vazio quando não discriminados). */
  items: z.array(
    z.object({
      description: z.string(),
      quantity: z.number().nullable(),
      unitPrice: z.number().nullable(),
      amount: z.number().nullable(),
    }),
  ),
});

export const receiptExtractionSchema = receiptLlmSchema.extend({
  issuedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'data deve ser YYYY-MM-DD')
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'moeda deve ser código ISO 4217 (ex.: BRL)')
    .nullable(),
});

export const receiptConfidencesSchema = z.object({
  merchantName: z.number(),
  merchantTaxId: z.number(),
  issuedAt: z.number(),
  totalAmount: z.number(),
  currency: z.number(),
  items: z.number(),
});

export type ReceiptExtraction = z.infer<typeof receiptExtractionSchema>;
