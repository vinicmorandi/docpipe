/** Fila de mensagens. Local: RabbitMQ; trocável por SQS sem tocar no pipeline. */
export interface QueuePort {
  /** Publica uma mensagem numa fila/rota. */
  publish(routingKey: string, message: unknown): Promise<void>;

  /** Registra um consumidor para uma fila. */
  consume<T = unknown>(
    queue: string,
    handler: (message: T) => Promise<void>,
  ): Promise<void>;
}

export const QUEUE_PORT = Symbol('QUEUE_PORT');
