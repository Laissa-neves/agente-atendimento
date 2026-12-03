import Anthropic from '@anthropic-ai/sdk';
import { LLMProvider, LLMRequest, LLMResponse, Message } from './types';

function toParam(message: Message): Anthropic.MessageParam {
  if (message.role === 'user') return { role: 'user', content: message.text };

  if (message.role === 'tool') {
    return {
      role: 'user',
      content: message.results.map((result) => ({
        type: 'tool_result' as const,
        tool_use_id: result.id,
        content: result.content,
        is_error: result.isError,
      })),
    };
  }

  if (message.raw) return { role: 'assistant', content: message.raw as Anthropic.ContentBlockParam[] };

  const content: Anthropic.ContentBlockParam[] = [];
  if (message.text) content.push({ type: 'text', text: message.text });
  for (const call of message.toolCalls) {
    content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
  }
  return { role: 'assistant', content };
}

export class AnthropicProvider implements LLMProvider {
  readonly name = 'anthropic';
  private client: Anthropic;

  constructor(
    private model: string,
    private maxTokens: number,
    client?: Anthropic,
  ) {
    // sem argumentos, o SDK lê a chave de ANTHROPIC_API_KEY
    this.client = client ?? new Anthropic();
  }

  async generate(request: LLMRequest): Promise<LLMResponse> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: this.maxTokens,
      system: request.system,
      messages: request.messages.map(toParam),
      ...(request.tools?.length && {
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
        })),
      }),
      ...(request.jsonSchema && {
        output_config: { format: { type: 'json_schema' as const, schema: request.jsonSchema } },
      }),
    });

    const usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };

    if (response.stop_reason === 'refusal') {
      return { text: 'Não posso ajudar com esse pedido.', toolCalls: [], usage };
    }
    if (response.stop_reason === 'max_tokens') {
      throw new Error('a resposta do modelo foi cortada pelo limite de tokens');
    }

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
    const toolCalls = response.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === 'tool_use')
      .map((block) => ({ id: block.id, name: block.name, input: block.input }));

    return { text, toolCalls, raw: response.content, usage };
  }
}
