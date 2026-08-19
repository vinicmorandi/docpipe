import { ConfigService } from '@nestjs/config';
import { decideRetry, RabbitMqQueueService } from './rabbitmq-queue.service';

const QUEUE = 'documents.process';

const makeConfig = (values: Record<string, string> = {}) =>
  ({
    get: jest.fn((key: string, fallback: string) => values[key] ?? fallback),
  }) as unknown as ConfigService;

const makeChannel = () => ({
  assertQueue: jest.fn().mockResolvedValue({ messageCount: 0 }),
  consume: jest.fn().mockResolvedValue(undefined),
  sendToQueue: jest.fn(),
  ack: jest.fn(),
  nack: jest.fn(),
});

const makeMsg = (body: unknown, headers?: Record<string, unknown>) => ({
  content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  properties: { headers },
});

/** Acesso ao que é privado no serviço — o teste exercita o caminho de falha. */
interface Internals {
  channel: unknown;
  handleMessage(
    msg: unknown,
    handler: (message: unknown) => Promise<void>,
    queue: string,
  ): Promise<void>;
}

describe('decideRetry', () => {
  it('primeira falha de 3 → reentrega contando a próxima tentativa', () => {
    expect(decideRetry(1, 3, false)).toEqual({ target: 'retry', attempts: 2 });
  });

  it('última tentativa esgotada → DLQ', () => {
    expect(decideRetry(3, 3, false)).toEqual({ target: 'dlq', attempts: 3 });
  });

  it('mensagem malformada → DLQ na hora, sem gastar tentativas', () => {
    expect(decideRetry(1, 3, true)).toEqual({ target: 'dlq', attempts: 1 });
  });
});

describe('RabbitMqQueueService', () => {
  let channel: ReturnType<typeof makeChannel>;
  let service: RabbitMqQueueService;
  let internals: Internals;

  beforeEach(() => {
    channel = makeChannel();
    service = new RabbitMqQueueService(
      makeConfig({ QUEUE_MAX_ATTEMPTS: '3', QUEUE_RETRY_DELAY_MS: '5000' }),
    );
    internals = service as unknown as Internals;
    internals.channel = channel;
  });

  it('consume declara fila principal, retry com TTL e DLQ', async () => {
    await service.consume(QUEUE, jest.fn());

    expect(channel.assertQueue).toHaveBeenCalledWith(QUEUE, { durable: true });
    expect(channel.assertQueue).toHaveBeenCalledWith(`${QUEUE}.retry`, {
      durable: true,
      arguments: {
        'x-message-ttl': 5000,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': QUEUE,
      },
    });
    expect(channel.assertQueue).toHaveBeenCalledWith(`${QUEUE}.dlq`, {
      durable: true,
    });
  });

  it('sucesso → ack e nada republicado', async () => {
    const handler = jest.fn().mockResolvedValue(undefined);

    await internals.handleMessage(makeMsg({ documentId: 'x' }), handler, QUEUE);

    expect(handler).toHaveBeenCalledWith({ documentId: 'x' });
    expect(channel.ack).toHaveBeenCalled();
    expect(channel.sendToQueue).not.toHaveBeenCalled();
  });

  it('falha na 1ª tentativa → vai pra fila de retry com contador incrementado', async () => {
    const handler = jest
      .fn()
      .mockRejectedValue(new Error('storage fora do ar'));

    await internals.handleMessage(makeMsg({ documentId: 'x' }), handler, QUEUE);

    const [queue, , options] = channel.sendToQueue.mock.calls[0];
    expect(queue).toBe(`${QUEUE}.retry`);
    expect(options.headers['x-attempts']).toBe(2);
    expect(options.headers['x-last-error']).toContain('storage fora do ar');
    // Ack, não nack: a cópia já está na fila de retry — nack reentregaria
    // na hora, furando o atraso e a contagem.
    expect(channel.ack).toHaveBeenCalled();
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('falha na última tentativa → DLQ preservando o primeiro erro', async () => {
    const handler = jest.fn().mockRejectedValue(new Error('banco fora do ar'));
    const msg = makeMsg(
      { documentId: 'x' },
      { 'x-attempts': 3, 'x-first-error': 'storage fora do ar' },
    );

    await internals.handleMessage(msg, handler, QUEUE);

    const [queue, , options] = channel.sendToQueue.mock.calls[0];
    expect(queue).toBe(`${QUEUE}.dlq`);
    expect(options.headers['x-first-error']).toBe('storage fora do ar');
    expect(options.headers['x-last-error']).toContain('banco fora do ar');
    expect(channel.ack).toHaveBeenCalled();
  });

  it('JSON inválido → DLQ direto, sem chamar o handler', async () => {
    const handler = jest.fn();

    await internals.handleMessage(makeMsg('{ não é json'), handler, QUEUE);

    expect(handler).not.toHaveBeenCalled();
    expect(channel.sendToQueue.mock.calls[0][0]).toBe(`${QUEUE}.dlq`);
    expect(channel.ack).toHaveBeenCalled();
  });

  it('depth usa assertQueue (checkQueue derrubaria o canal se a fila não existir)', async () => {
    channel.assertQueue.mockResolvedValue({ messageCount: 7 });

    await expect(service.depth(`${QUEUE}.dlq`)).resolves.toBe(7);
    expect(channel.assertQueue).toHaveBeenCalledWith(`${QUEUE}.dlq`, {
      durable: true,
    });
  });
});
