import { LLMProvider, LLMRequest, LLMResponse } from '../src/llm/types';

const usage = { inputTokens: 10, outputTokens: 5 };

export const say = (text: string): LLMResponse => ({ text, toolCalls: [], usage });

export const callTool = (name: string, input: unknown, id = 'call_1'): LLMResponse => ({
  text: '',
  toolCalls: [{ id, name, input }],
  usage,
});

// devolve respostas prontas, na ordem, e guarda o que recebeu
export class ScriptedProvider implements LLMProvider {
  readonly name = 'roteiro';
  readonly requests: LLMRequest[] = [];

  constructor(private script: LLMResponse[]) {}

  async generate(request: LLMRequest): Promise<LLMResponse> {
    this.requests.push({ ...request, messages: [...request.messages] });
    // sem mais respostas no roteiro, repete a última
    return this.script.length > 1 ? this.script.shift()! : this.script[0];
  }
}
