import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { QueuePort } from './queue.port';

/**
 * Adapter RabbitMQ (amqplib). Fica isolado atrás da QueuePort — trocar por SQS
 * é implementar outra classe e ajustar o provider, sem tocar no pipeline.
 */
@Injectable()
export class RabbitMqQueueService
  implements QueuePort, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RabbitMqQueueService.name);
  private connection?: ChannelModel;
  private channel?: Channel;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>(
      'RABBITMQ_URL',
      'amqp://localhost:5672',
    );
    this.connection = await connect(url);
    this.channel = await this.connection.createChannel();
    // Um documento por vez por worker: processamento com LLM é lento e caro,
    // então melhor distribuir do que acumular num consumidor só.
    await this.channel.prefetch(1);
    this.logger.log('Conectado ao RabbitMQ');
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  async publish(routingKey: string, message: unknown): Promise<void> {
    const channel = this.requireChannel();
    await channel.assertQueue(routingKey, { durable: true });
    channel.sendToQueue(routingKey, Buffer.from(JSON.stringify(message)), {
      persistent: true,
      contentType: 'application/json',
    });
  }

  async consume<T = unknown>(
    queue: string,
    handler: (message: T) => Promise<void>,
  ): Promise<void> {
    const channel = this.requireChannel();
    await channel.assertQueue(queue, { durable: true });
    await channel.consume(queue, (msg) => {
      void this.handleMessage(msg, handler);
    });
    this.logger.log(`Consumindo fila "${queue}"`);
  }

  private async handleMessage<T>(
    msg: ConsumeMessage | null,
    handler: (message: T) => Promise<void>,
  ): Promise<void> {
    if (!msg || !this.channel) return;
    try {
      const parsed = JSON.parse(msg.content.toString()) as T;
      await handler(parsed);
      this.channel.ack(msg);
    } catch (error) {
      // Sem requeue: mensagem inválida/handler quebrado entraria em loop
      // infinito. DLQ para reprocessamento fica pro "at scale" (README).
      this.logger.error(
        `Falha ao processar mensagem: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.channel.nack(msg, false, false);
    }
  }

  private requireChannel(): Channel {
    if (!this.channel) {
      throw new Error('Canal RabbitMQ indisponível — módulo não inicializado');
    }
    return this.channel;
  }
}
