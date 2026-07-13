/**
 * Contrato do adapter de fila. A implementação concreta (RabbitMQ via amqplib)
 * entra na etapa 2. Deixar isolado atrás desta porta é o que permite trocar
 * por SQS sem tocar no resto do pipeline.
 */
export interface QueuePort {
  /** Publica uma mensagem numa fila/rota. */
  publish(routingKey: string, message: unknown): Promise<void>;

  /** Registra um consumidor para uma fila. */
  consume<T = unknown>(
    queue: string,
    handler: (message: T) => Promise<void>,
  ): Promise<void>;
}

/** Token de injeção do NestJS para o adapter de fila. */
export const QUEUE_PORT = Symbol('QUEUE_PORT');
