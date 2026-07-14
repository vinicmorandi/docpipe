import { z } from 'zod';

/**
 * Mensagem publicada pela API quando um documento entra na fila.
 * O worker valida com este mesmo schema antes de processar — contrato
 * único dos dois lados do cano.
 */
export const documentQueuedMessageSchema = z.object({
  documentId: z.string().uuid(),
});

export type DocumentQueuedMessage = z.infer<typeof documentQueuedMessageSchema>;
