import { z } from 'zod';

/**
 * Dados extraídos de recibo / nota fiscal — o 1º tipo ponta a ponta (etapa 2).
 *
 * Campos usam `nullable()` (não `optional()`): o modo strict dos structured
 * outputs da OpenAI exige todas as propriedades presentes; ausência de valor
 * é representada por null.
 */
export const receiptExtractionSchema = z.object({
  /** Nome do estabelecimento emissor. */
  merchantName: z.string().nullable(),
  /** CNPJ/CPF (ou equivalente) do emissor, como aparece no documento. */
  merchantTaxId: z.string().nullable(),
  /** Data de emissão em ISO 8601 (YYYY-MM-DD). */
  issuedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'data deve ser YYYY-MM-DD')
    .nullable(),
  /** Valor total do documento. */
  totalAmount: z.number().nullable(),
  /** Moeda em ISO 4217 (BRL, USD, …). */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'moeda deve ser código ISO 4217 (ex.: BRL)')
    .nullable(),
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

export type ReceiptExtraction = z.infer<typeof receiptExtractionSchema>;
