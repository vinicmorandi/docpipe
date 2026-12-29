import {
  Body,
  Controller,
  DefaultValuePipe,
  FileTypeValidator,
  Get,
  HttpStatus,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { UploadLimitsGuard } from '../demo-limits/upload-limits.guard';
import { DocumentsService } from './documents.service';
import {
  DocumentResponseDto,
  UploadResponseDto,
} from './dto/document-response.dto';
import {
  ReviewBody,
  reviewBodySchema,
  ReviewRequestDto,
} from './dto/review-request.dto';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIME = /^(application\/pdf|image\/(jpeg|png|webp))$/;

@ApiTags('documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @UseGuards(UploadLimitsGuard)
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({
    summary: 'Envia um documento para processamento',
    description:
      'Armazena o arquivo, registra o documento e o enfileira para ' +
      'classificação/extração. Idempotente por hash do conteúdo: reenviar o ' +
      'mesmo arquivo devolve o registro existente (deduplicated=true). ' +
      'Única rota sujeita aos limites da demo (ver /health).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'PDF ou imagem (jpeg/png/webp), até 10 MB',
        },
      },
    },
  })
  @ApiCreatedResponse({ type: UploadResponseDto })
  @ApiTooManyRequestsResponse({
    description: 'Limite por IP ou teto diário da demo atingido',
  })
  @ApiServiceUnavailableResponse({
    description: 'Uploads desativados (kill switch da demo)',
  })
  async upload(
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_FILE_SIZE_BYTES }),
          new FileTypeValidator({ fileType: ALLOWED_MIME }),
        ],
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      }),
    )
    file: Express.Multer.File,
  ): Promise<UploadResponseDto> {
    const { document, deduplicated } = await this.documentsService.upload(file);
    return { ...DocumentResponseDto.fromEntity(document), deduplicated };
  }

  @Get()
  @ApiOperation({ summary: 'Lista documentos (mais recentes primeiro)' })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Quantidade (1–100, default 20)',
  })
  @ApiOkResponse({ type: [DocumentResponseDto] })
  async list(
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ): Promise<DocumentResponseDto[]> {
    const documents = await this.documentsService.list(limit);
    return documents.map((doc) => DocumentResponseDto.fromEntity(doc));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta status e dados de um documento' })
  @ApiOkResponse({ type: DocumentResponseDto })
  @ApiNotFoundResponse({ description: 'Documento não encontrado' })
  async findById(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DocumentResponseDto> {
    const document = await this.documentsService.findById(id);
    return DocumentResponseDto.fromEntity(document);
  }

  @Get(':id/file')
  @ApiOperation({
    summary: 'Baixa o arquivo original',
    description:
      'Serve o PDF ou a imagem enviada, inline, para a mesa de revisão ' +
      'mostrar o documento ao lado dos campos extraídos.',
  })
  @ApiOkResponse({ description: 'O arquivo, com o Content-Type do upload' })
  @ApiNotFoundResponse({ description: 'Documento não encontrado' })
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { body, mimeType, fileName } =
      await this.documentsService.getFile(id);
    res.set({
      'Content-Type': mimeType,
      // inline: o navegador mostra; o nome vai codificado (pode ter acento)
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      // o conteúdo de um id nunca muda (idempotência por sha256)
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(body);
  }

  @Post(':id/review')
  @ApiOperation({
    summary: 'Correção humana dos dados extraídos',
    description:
      'Valida os dados corrigidos contra o mesmo schema Zod do tipo do ' +
      'documento, guarda o par original/corrigido e limpa o needs_review.',
  })
  @ApiBody({ type: ReviewRequestDto })
  @ApiOkResponse({ type: DocumentResponseDto })
  @ApiNotFoundResponse({ description: 'Documento não encontrado' })
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reviewBodySchema)) body: ReviewBody,
  ): Promise<DocumentResponseDto> {
    const document = await this.documentsService.review(id, body.data);
    return DocumentResponseDto.fromEntity(document);
  }
}
