import { ClassifierService } from './classifier.service';
import type { LlmPort } from '@app/llm';

const attachment = {
  buffer: Buffer.from('pdf'),
  mimeType: 'application/pdf',
  fileName: 'doc.pdf',
};

describe('ClassifierService', () => {
  it('devolve o tipo classificado com usage', async () => {
    const llm = {
      completeStructured: jest.fn().mockResolvedValue({
        content: { type: 'receipt' },
        usage: { promptTokens: 20, completionTokens: 3 },
        model: 'gpt-test',
      }),
    };
    const service = new ClassifierService(llm as unknown as LlmPort);

    const result = await service.classify(attachment);

    expect(result).toEqual({
      type: 'receipt',
      usage: { promptTokens: 20, completionTokens: 3 },
      model: 'gpt-test',
    });
    const call = llm.completeStructured.mock.calls[0][0];
    expect(call.schemaName).toBe('document_classification');
    expect(call.attachment).toBe(attachment);
  });

  it('rejeita conteúdo fora do enum (cinto de segurança)', async () => {
    const llm = {
      completeStructured: jest.fn().mockResolvedValue({
        content: { type: 'nota-fiscal' },
        usage: { promptTokens: 20, completionTokens: 3 },
        model: 'gpt-test',
      }),
    };
    const service = new ClassifierService(llm as unknown as LlmPort);

    await expect(service.classify(attachment)).rejects.toThrow();
  });
});
