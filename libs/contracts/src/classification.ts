import { z } from 'zod';

/**
 * Tipos que o classificador reconhece. `other` cobre tudo que não é um dos
 * 3 tipos do MVP — vira FAILED com erro explicativo, nunca extração errada.
 */
export const documentTypeValues = [
  'receipt',
  'resume',
  'invoice',
  'other',
] as const;

export type DocumentTypeValue = (typeof documentTypeValues)[number];

/** Saída estruturada da classificação — enum fechado, nada de texto solto. */
export const classificationSchema = z.object({
  type: z.enum(documentTypeValues),
});

export type ClassificationResult = z.infer<typeof classificationSchema>;
