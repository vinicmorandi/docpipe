import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * Só o shape do body; a validação dos campos acontece no service, contra o
 * mesmo schema Zod usado na extração.
 */
export const reviewBodySchema = z.object({
  data: z.record(z.unknown()),
});

export type ReviewBody = z.infer<typeof reviewBodySchema>;

export class ReviewRequestDto {
  @ApiProperty({
    description:
      'Dados corrigidos pelo revisor — mesmo formato de extraction.data; ' +
      'validados contra o schema do tipo do documento',
    type: 'object',
    additionalProperties: true,
  })
  data!: Record<string, unknown>;
}
