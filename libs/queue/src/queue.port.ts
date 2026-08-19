/** Fila de mensagens. Local: RabbitMQ; trocável por SQS sem tocar no pipeline. */
export interface QueuePort {
  /** Publica uma mensagem numa fila/rota. */
  publish(routingKey: string, message: unknown): Promise<void>;

  /** Registra um consumidor para uma fila. */
  consume<T = unknown>(
    queue: string,
    handler: (message: T) => Promise<void>,
  ): Promise<void>;

  /** Mensagens prontas numa fila. Usado pelo /metrics p/ enxergar a DLQ. */
  depth(queue: string): Promise<number>;
}

export const QUEUE_PORT = Symbol('QUEUE_PORT');

/** Fila de reentrega com atraso, derivada do nome da fila principal. */
export const retryQueueOf = (queue: string): string => `${queue}.retry`;

/** Fila terminal: o que falhou além do limite de tentativas para aqui. */
export const deadLetterQueueOf = (queue: string): string => `${queue}.dlq`;
