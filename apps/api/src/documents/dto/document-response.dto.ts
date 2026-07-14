import { ApiProperty } from '@nestjs/swagger';
import { Document, DocumentStatus } from '@prisma/client';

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

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(document: Document): DocumentResponseDto {
    const dto = new DocumentResponseDto();
    dto.id = document.id;
    dto.fileName = document.fileName;
    dto.mimeType = document.mimeType;
    dto.sizeBytes = document.sizeBytes;
    dto.sha256 = document.sha256;
    dto.status = document.status;
    dto.createdAt = document.createdAt;
    dto.updatedAt = document.updatedAt;
    return dto;
  }
}

export class UploadResponseDto extends DocumentResponseDto {
  @ApiProperty({
    description: 'true quando o mesmo conteúdo já tinha sido enviado antes',
  })
  deduplicated!: boolean;
}
