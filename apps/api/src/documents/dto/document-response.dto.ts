import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Document, DocumentStatus, DocumentType } from '@prisma/client';
import type { DocumentWithExtraction } from '../documents.service';

export class ExtractionResponseDto {
  @ApiProperty({
    description: 'Dados extraídos, validados pelo schema do tipo',
  })
  data!: unknown;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Confidence (0–1) por atributo de topo, informada pelo LLM',
  })
  confidences?: unknown;

  @ApiProperty({ example: 'gpt-4o-mini' })
  model!: string;

  @ApiProperty({ description: 'Tokens de prompt (classificação + extração)' })
  promptTokens!: number;

  @ApiProperty({ description: 'Tokens de resposta (classificação + extração)' })
  completionTokens!: number;

  @ApiProperty({
    description: 'Retries de validação necessários (0 = passou de primeira)',
  })
  retries!: number;
}

export class DocumentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'nota-fiscal.pdf' })
  fileName!: string;

  @ApiProperty({ example: 'application/pdf' })
  mimeType!: string;

  @ApiProperty({ example: 48213 })
  sizeBytes!: number;

  @ApiProperty({ description: 'Hash do conteúdo (chave de idempotência)' })
  sha256!: string;

  @ApiProperty({ enum: DocumentStatus, enumName: 'DocumentStatus' })
  status!: DocumentStatus;

  @ApiPropertyOptional({
    enum: DocumentType,
    enumName: 'DocumentType',
    nullable: true,
    description: 'Tipo classificado pelo LLM (null enquanto não processado)',
  })
  type!: DocumentType | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Motivo da falha quando status = FAILED',
  })
  error!: string | null;

  @ApiProperty({
    description:
      'true quando alguma confidence ficou abaixo do limiar — pede revisão humana',
  })
  needsReview!: boolean;

  @ApiPropertyOptional({ nullable: true, type: ExtractionResponseDto })
  extraction?: ExtractionResponseDto | null;

  @ApiPropertyOptional({ nullable: true })
  processedAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(
    document: Document | DocumentWithExtraction,
  ): DocumentResponseDto {
    const dto = new DocumentResponseDto();
    dto.id = document.id;
    dto.fileName = document.fileName;
    dto.mimeType = document.mimeType;
    dto.sizeBytes = document.sizeBytes;
    dto.sha256 = document.sha256;
    dto.status = document.status;
    dto.type = document.type;
    dto.error = document.error;
    dto.needsReview = document.needsReview;
    dto.processedAt = document.processedAt;
    dto.createdAt = document.createdAt;
    dto.updatedAt = document.updatedAt;

    if ('extraction' in document && document.extraction) {
      dto.extraction = {
        data: document.extraction.data,
        confidences: document.extraction.confidences,
        model: document.extraction.model,
        promptTokens: document.extraction.promptTokens,
        completionTokens: document.extraction.completionTokens,
        retries: document.extraction.retries,
      };
    }
    return dto;
  }
}

export class UploadResponseDto extends DocumentResponseDto {
  @ApiProperty({
    description: 'true quando o mesmo conteúdo já tinha sido enviado antes',
  })
  deduplicated!: boolean;
}
