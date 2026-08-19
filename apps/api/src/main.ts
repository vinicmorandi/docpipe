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

  // Atrás de proxy/load balancer, req.ip só é o IP real do cliente com isto
  // ligado — e é nele que o limite por IP da demo se apoia. Number = quantos
  // proxies confiar; fica desligado local, onde não há nenhum.
  const trustProxy = parseInt(config.get<string>('TRUST_PROXY', '0'), 10);
  if (trustProxy > 0) app.set('trust proxy', trustProxy);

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
