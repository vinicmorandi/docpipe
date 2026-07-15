import { Module } from '@nestjs/common';
import { LLM_PORT } from './llm.port';
import { OpenAiLlmService } from './openai-llm.service';

@Module({
  providers: [{ provide: LLM_PORT, useClass: OpenAiLlmService }],
  exports: [LLM_PORT],
})
export class LlmModule {}
