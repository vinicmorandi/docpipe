import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { WEB_DIST } from './demo/demo.controller';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  // index: false — a raiz passa pelo DemoController, que dá erro claro
  // quando o build do front não existe.
  app.useStaticAssets(WEB_DIST, { index: false });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('docpipe')
    .setDescription('Pipeline de extração de documentos com LLM')
    .setVersion('0.0.1')
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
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
