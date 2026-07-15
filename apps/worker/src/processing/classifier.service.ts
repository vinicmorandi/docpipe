import { Inject, Injectable } from '@nestjs/common';
import { classificationSchema, DocumentTypeValue } from '@app/contracts';
import { LLM_PORT, LlmAttachment, LlmPort, LlmUsage } from '@app/llm';

const SYSTEM_PROMPT = `You are a document classifier. Look at the attached document and classify it into exactly one of these types:
- "receipt": receipts, fiscal receipts, invoices from purchases (nota fiscal, cupom fiscal, recibo)
- "resume": CVs and resumes (currículo)
- "invoice": bills and utility invoices to be paid (fatura, boleto, conta de luz/água/telefone)
- "other": anything that does not clearly fit the types above

When in doubt between two types, prefer "other" over guessing.`;

export interface ClassifierOutput {
  type: DocumentTypeValue;
  usage: LlmUsage;
  model: string;
}

@Injectable()
export class ClassifierService {
  constructor(@Inject(LLM_PORT) private readonly llm: LlmPort) {}

  async classify(attachment: LlmAttachment): Promise<ClassifierOutput> {
    const response = await this.llm.completeStructured({
      system: SYSTEM_PROMPT,
      user: 'Classify the attached document.',
      attachment,
      schema: classificationSchema,
      schemaName: 'document_classification',
    });

    // Saída é enum fechado via structured output; o parse aqui é cinto de
    // segurança — se falhar, o processor marca o documento como FAILED.
    const { type } = classificationSchema.parse(response.content);
    return { type, usage: response.usage, model: response.model };
  }
}
