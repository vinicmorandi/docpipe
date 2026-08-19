import { Inject, Injectable } from '@nestjs/common';
import { classificationSchema, DocumentTypeValue } from '@app/contracts';
import { LLM_PORT, LlmAttachment, LlmPort, LlmUsage } from '@app/llm';
import { CLASSIFIER_SYSTEM_PROMPT, CLASSIFIER_USER_PROMPT } from './prompts';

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
      system: CLASSIFIER_SYSTEM_PROMPT,
      user: CLASSIFIER_USER_PROMPT,
      attachment,
      schema: classificationSchema,
      schemaName: 'document_classification',
    });

    const { type } = classificationSchema.parse(response.content);
    return { type, usage: response.usage, model: response.model };
  }
}
