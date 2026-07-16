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

const fullConfidences = {
  merchantName: 0.95,
  merchantTaxId: 0.9,
  issuedAt: 0.9,
  totalAmount: 0.99,
  currency: 0.8,
  items: 0.85,
};

const llmResponse = (
  data: unknown,
  confidences: unknown = fullConfidences,
  tokens = { promptTokens: 100, completionTokens: 50 },
): LlmStructuredResponse => ({
  content: { data, confidences },
  usage: tokens,
  model: 'gpt-test',
});

describe('ExtractorService', () => {
  let llm: { completeStructured: jest.Mock };
  let service: ExtractorService;

  beforeEach(() => {
    llm = { completeStructured: jest.fn() };
    service = new ExtractorService(llm as unknown as LlmPort);
  });

  it('suporta os 3 tipos do MVP, mas não "other"', () => {
    expect(service.supports('receipt')).toBe(true);
    expect(service.supports('resume')).toBe(true);
    expect(service.supports('invoice')).toBe(true);
    expect(service.supports('other')).toBe(false);
  });

  it('rejeita tipo sem extração implementada', async () => {
    await expect(service.extract('other', attachment)).rejects.toThrow(
      UnsupportedDocumentTypeError,
    );
  });

  it('extrai válido de primeira (0 retries), separando data e confidences', async () => {
    llm.completeStructured.mockResolvedValue(llmResponse(validReceipt));

    const result = await service.extract('receipt', attachment);

    expect(result.retries).toBe(0);
    expect(result.data).toEqual(validReceipt);
    expect(result.confidences).toEqual(fullConfidences);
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

  it('extrai currículo', async () => {
    const resume = {
      fullName: 'Ana Souza',
      email: 'ana@example.com',
      phone: null,
      location: 'São Paulo - SP',
      summary: null,
      skills: ['Figma'],
      experience: [],
      education: [],
    };
    const confidences = {
      fullName: 0.9,
      email: 0.9,
      phone: 0,
      location: 0.8,
      summary: 0,
      skills: 0.9,
      experience: 0.5,
      education: 0.5,
    };
    llm.completeStructured.mockResolvedValue({
      content: { data: resume, confidences },
      usage: { promptTokens: 80, completionTokens: 40 },
      model: 'gpt-test',
    });

    const result = await service.extract('resume', attachment);

    expect(result.data).toEqual(resume);
    expect(result.confidences).toEqual(confidences);
  });
});
