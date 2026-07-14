import { Module } from '@nestjs/common';
import { QUEUE_PORT } from './queue.port';
import { RabbitMqQueueService } from './rabbitmq-queue.service';

@Module({
  providers: [{ provide: QUEUE_PORT, useClass: RabbitMqQueueService }],
  exports: [QUEUE_PORT],
})
export class QueueModule {}
