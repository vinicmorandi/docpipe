import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import {
  LlmAttachment,
  LlmPort,
  LlmStructuredRequest,
  LlmStructuredResponse,
} from './llm.port';

/**
 * Adapter OpenAI com structured outputs (JSON Schema strict). PDFs vão como
 * file input; imagens como image_url — ambos base64, sem upload prévio.
 */
@Injectable()
export class OpenAiLlmService implements LlmPort {
  private readonly logger = new Logger(OpenAiLlmService.name);
  private client?: OpenAI;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(private readonly config: ConfigService) {
    this.model = config.get<string>('OPENAI_MODEL', 'gpt-4o-mini');
    // O default do SDK é 10 min e 2 retries — com prefetch(1), uma requisição
    // pendurada trava a fila inteira por meia hora. Melhor falhar rápido: o
    // documento vira FAILED com o motivo e reenviar o arquivo reenfileira.
    this.timeoutMs = parseInt(
      config.get<string>('OPENAI_TIMEOUT_MS', '90000'),
      10,
    );
    this.maxRetries = parseInt(
      config.get<string>('OPENAI_MAX_RETRIES', '2'),
      10,
    );
  }

  // Lazy: sem OPENAI_API_KEY o worker ainda boota (docs falham com erro claro
  // em vez de derrubar o processo no construtor).
  private getClient(): OpenAI {
    if (!this.client) {
      const apiKey = this.config.get<string>('OPENAI_API_KEY');
      if (!apiKey) {
        throw new Error(
          'OPENAI_API_KEY não configurada — defina no .env para processar documentos',
        );
      }
      this.client = new OpenAI({
        apiKey,
        timeout: this.timeoutMs,
        maxRetries: this.maxRetries,
      });
    }
    return this.client;
  }

  async completeStructured(
    request: LlmStructuredRequest,
  ): Promise<LlmStructuredResponse> {
    const content: OpenAI.Chat.ChatCompletionContentPart[] = [
      { type: 'text', text: request.user },
    ];
    if (request.attachment) {
      content.push(this.toContentPart(request.attachment));
    }

    const completion = await this.getClient().chat.completions.create({
      model: this.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content },
      ],
      response_format: zodResponseFormat(request.schema, request.schemaName),
    });

    const message = completion.choices[0]?.message;
    if (!message || message.refusal) {
      throw new Error(
        `LLM recusou a requisição: ${message?.refusal ?? 'resposta vazia'}`,
      );
    }
    if (!message.content) {
      throw new Error('LLM devolveu resposta sem conteúdo');
    }

    const usage = {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
    };
    this.logger.debug(
      `${request.schemaName}: tokens prompt=${usage.promptTokens} completion=${usage.completionTokens}`,
    );

    return {
      content: JSON.parse(message.content) as unknown,
      usage,
      model: completion.model,
    };
  }

  private toContentPart(
    attachment: LlmAttachment,
  ): OpenAI.Chat.ChatCompletionContentPart {
    const base64 = attachment.buffer.toString('base64');
    if (attachment.mimeType === 'application/pdf') {
      return {
        type: 'file',
        file: {
          filename: attachment.fileName,
          file_data: `data:application/pdf;base64,${base64}`,
        },
      };
    }
    return {
      type: 'image_url',
      image_url: { url: `data:${attachment.mimeType};base64,${base64}` },
    };
  }
}
