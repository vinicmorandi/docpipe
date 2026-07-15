import {
  ExtractorService,
  UnsupportedDocumentTypeError,
} from './extractor.service';
import type { LlmPort, LlmStructuredResponse } from '@app/llm';

const attachment = {
  buffer: Buffer.from('pdf'),
  mimeType: 'application/pdf',
  fileName: 'nota.pdf',
};

const validReceipt = {
  merchantName: 'Padaria do Zé',
  merchantTaxId: '12.345.678/0001-90',
  issuedAt: '2026-07-10',
  totalAmount: 42.5,
  currency: 'BRL',
  items: [
    { description: 'Pão francês', quantity: 10, unitPrice: 0.85, amount: 8.5 },
  ],
};

const llmResponse = (
  content: unknown,
  tokens = { promptTokens: 100, completionTokens: 50 },
): LlmStructuredResponse => ({ content, usage: tokens, model: 'gpt-test' });

describe('ExtractorService', () => {
  let llm: { completeStructured: jest.Mock };
  let service: ExtractorService;

  beforeEach(() => {
    llm = { completeStructured: jest.fn() };
    service = new ExtractorService(llm as unknown as LlmPort);
  });

  it('só suporta receipt na etapa 2', () => {
    expect(service.supports('receipt')).toBe(true);
    expect(service.supports('resume')).toBe(false);
    expect(service.supports('invoice')).toBe(false);
    expect(service.supports('other')).toBe(false);
  });

  it('rejeita tipo sem extração implementada', async () => {
    await expect(service.extract('resume', attachment)).rejects.toThrow(
      UnsupportedDocumentTypeError,
    );
  });

  it('extrai válido de primeira (0 retries)', async () => {
    llm.completeStructured.mockResolvedValue(llmResponse(validReceipt));

    const result = await service.extract('receipt', attachment);

    expect(result.retries).toBe(0);
    expect(result.data).toEqual(validReceipt);
    expect(result.usage).toEqual({ promptTokens: 100, completionTokens: 50 });
    expect(llm.completeStructured).toHaveBeenCalledTimes(1);
  });

  it('reprova na validação → retry com o erro no prompt → sucesso', async () => {
    const invalid = { ...validReceipt, issuedAt: '10/07/2026' }; // formato errado
    llm.completeStructured
      .mockResolvedValueOnce(llmResponse(invalid))
      .mockResolvedValueOnce(llmResponse(validReceipt));

    const result = await service.extract('receipt', attachment);

    expect(result.retries).toBe(1);
    expect(result.data).toEqual(validReceipt);
    // Usage acumula as duas chamadas
    expect(result.usage).toEqual({ promptTokens: 200, completionTokens: 100 });
    // O retry leva o feedback do erro de validação no prompt
    const secondCall = llm.completeStructured.mock.calls[1][0];
    expect(secondCall.user).toContain('failed validation');
    expect(secondCall.user).toContain('issuedAt');
  });

  it('reprova duas vezes → falha de vez', async () => {
    const invalid = { ...validReceipt, currency: 'reais' };
    llm.completeStructured.mockResolvedValue(llmResponse(invalid));

    await expect(service.extract('receipt', attachment)).rejects.toThrow(
      /após 2 tentativas/,
    );
    expect(llm.completeStructured).toHaveBeenCalledTimes(2);
  });
});
