import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  // O worker não expõe HTTP: sobe só o contexto de aplicação do Nest.
  const app = await NestFactory.createApplicationContext(WorkerModule);
  await app.init();

  Logger.log('Worker no ar — consumidor da fila entra na etapa 2', 'Bootstrap');
}

void bootstrap();
