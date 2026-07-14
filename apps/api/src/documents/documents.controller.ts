import {
  Controller,
  FileTypeValidator,
  Get,
  HttpStatus,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../common/api-key.guard';
import { DocumentsService } from './documents.service';
import {
  DocumentResponseDto,
  UploadResponseDto,
} from './dto/document-response.dto';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
// PDF e imagens — os 3 tipos do MVP chegam nesses formatos.
const ALLOWED_MIME = /^(application\/pdf|image\/(jpeg|png|webp))$/;

@ApiTags('documents')
@ApiSecurity('api-key')
@ApiUnauthorizedResponse({ description: 'API key inválida ou ausente' })
@UseGuards(ApiKeyGuard)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({
    summary: 'Envia um documento para processamento',
    description:
      'Armazena o arquivo, registra o documento e o enfileira para ' +
      'classificação/extração. Idempotente por hash do conteúdo: reenviar o ' +
      'mesmo arquivo devolve o registro existente (deduplicated=true).',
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
}
