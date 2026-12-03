export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export type Message =
  | { role: 'user'; text: string }
  // raw guarda a resposta original do provedor, que precisa voltar intacta na chamada seguinte
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; raw?: unknown }
  | { role: 'tool'; results: { id: string; content: string; isError: boolean }[] };

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LLMRequest {
  system: string;
  messages: Message[];
  tools?: ToolDefinition[];
  // quando informado, a resposta deve ser um JSON nesse formato
  jsonSchema?: Record<string, unknown>;
}

export interface LLMResponse {
  text: string;
  toolCalls: ToolCall[];
  raw?: unknown;
  usage: { inputTokens: number; outputTokens: number };
}

export interface LLMProvider {
  readonly name: string;
  generate(request: LLMRequest): Promise<LLMResponse>;
}
