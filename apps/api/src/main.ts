import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  // A validação de payloads usará Zod (decisão do projeto), via um pipe próprio
  // que entra junto com os primeiros DTOs na etapa 1.

  const swaggerConfig = new DocumentBuilder()
    .setTitle('docpipe')
    .setDescription('Pipeline de extração de documentos com LLM')
    .setVersion('0.0.1')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api', app, document);

  const port = config.get<number>('PORT', 3000);
  await app.listen(port);

  Logger.log(
    `API no ar em http://localhost:${port} — Swagger em /api`,
    'Bootstrap',
  );
}

void bootstrap();
