import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { deadLetterQueueOf, QueuePort, retryQueueOf } from './queue.port';

/** Onde uma mensagem que falhou deve ir. */
export interface RetryDecision {
  target: 'retry' | 'dlq';
  /** Número da tentativa que a mensagem carregará ao ser reentregue. */
  attempts: number;
}

/**
 * Mensagem malformada vai direto pra DLQ: reprocessar o mesmo payload nunca
 * muda de resultado, só queima tempo de fila. Falha de infra (storage/banco
 * fora do ar) ganha as tentativas restantes antes de virar terminal.
 */
export function decideRetry(
  attempts: number,
  maxAttempts: number,
  malformed: boolean,
): RetryDecision {
  if (malformed || attempts >= maxAttempts) return { target: 'dlq', attempts };
  return { target: 'retry', attempts: attempts + 1 };
}

@Injectable()
export class RabbitMqQueueService
  implements QueuePort, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RabbitMqQueueService.name);
  private connection?: ChannelModel;
  private channel?: Channel;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;

  constructor(private readonly config: ConfigService) {
    this.maxAttempts = parseInt(
      config.get<string>('QUEUE_MAX_ATTEMPTS', '3'),
      10,
    );
    this.retryDelayMs = parseInt(
      config.get<string>('QUEUE_RETRY_DELAY_MS', '5000'),
      10,
    );
  }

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
    this.sendTo(routingKey, Buffer.from(JSON.stringify(message)));
  }

  async consume<T = unknown>(
    queue: string,
    handler: (message: T) => Promise<void>,
  ): Promise<void> {
    const channel = this.requireChannel();
    await this.assertTopology(queue);
    await channel.consume(queue, (msg) => {
      void this.handleMessage(msg, handler, queue);
    });
    this.logger.log(
      `Consumindo fila "${queue}" (até ${this.maxAttempts} tentativas, ` +
        `${this.retryDelayMs}ms entre elas, sobra vai pra ${deadLetterQueueOf(queue)})`,
    );
  }

  async depth(queue: string): Promise<number> {
    const channel = this.requireChannel();
    // assertQueue em vez de checkQueue: checkQueue numa fila inexistente
    // devolve 404 E derruba o canal; assert é idempotente e não derruba nada.
    const { messageCount } = await channel.assertQueue(queue, {
      durable: true,
    });
    return messageCount;
  }

  /**
   * Fila principal (args default, pra não colidir com filas já existentes) +
   * fila de retry, cujo TTL expirado devolve a mensagem à principal via
   * dead-letter, + DLQ terminal. O ciclo de retry é feito publicando, não com
   * DLX na fila principal — assim a fila principal nunca muda de argumentos.
   */
  private async assertTopology(queue: string): Promise<void> {
    const channel = this.requireChannel();
    await channel.assertQueue(queue, { durable: true });
    await channel.assertQueue(retryQueueOf(queue), {
      durable: true,
      arguments: {
        'x-message-ttl': this.retryDelayMs,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': queue,
      },
    });
    await channel.assertQueue(deadLetterQueueOf(queue), { durable: true });
  }

  private async handleMessage<T>(
    msg: ConsumeMessage | null,
    handler: (message: T) => Promise<void>,
    queue: string,
  ): Promise<void> {
    if (!msg || !this.channel) return;
    const attempts = Number(msg.properties.headers?.['x-attempts'] ?? 1);
    let malformed = false;

    try {
      let parsed: T;
      try {
        parsed = JSON.parse(msg.content.toString()) as T;
      } catch (error) {
        malformed = true;
        throw error;
      }
      await handler(parsed);
      this.channel.ack(msg);
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.park(msg, queue, attempts, malformed, reason);
      // Ack sempre: a mensagem já foi copiada pra fila de retry ou pra DLQ.
      // Um nack aqui reentregaria de imediato, sem atraso e sem contagem.
      this.channel.ack(msg);
    }
  }

  private park(
    msg: ConsumeMessage,
    queue: string,
    attempts: number,
    malformed: boolean,
    reason: string,
  ): void {
    const decision = decideRetry(attempts, this.maxAttempts, malformed);
    const headers = {
      'x-attempts': decision.attempts,
      'x-first-error': msg.properties.headers?.['x-first-error'] ?? reason,
      'x-last-error': reason,
      'x-origin-queue': queue,
    };

    if (decision.target === 'retry') {
      this.sendTo(retryQueueOf(queue), msg.content, headers);
      this.logger.warn(
        `Falha (tentativa ${attempts}/${this.maxAttempts}), reentrega em ` +
          `${this.retryDelayMs}ms: ${reason}`,
      );
      return;
    }

    this.sendTo(deadLetterQueueOf(queue), msg.content, headers);
    this.logger.error(
      malformed
        ? `Mensagem malformada descartada na DLQ: ${reason}`
        : `Esgotadas ${this.maxAttempts} tentativas, mensagem na DLQ: ${reason}`,
    );
  }

  private sendTo(
    queue: string,
    content: Buffer,
    headers?: Record<string, unknown>,
  ): void {
    this.requireChannel().sendToQueue(queue, content, {
      persistent: true,
      contentType: 'application/json',
      ...(headers ? { headers } : {}),
    });
  }

  private requireChannel(): Channel {
    if (!this.channel) {
      throw new Error('Canal RabbitMQ indisponível — módulo não inicializado');
    }
    return this.channel;
  }
}
