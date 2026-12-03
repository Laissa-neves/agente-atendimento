import { z } from 'zod';
import { LLMProvider, Message, ToolDefinition } from '../llm/types';
import { executeTool, Tool } from '../tools';

export const SYSTEM_PROMPT = `Você é o assistente da equipe de atendimento de uma operadora de internet por assinatura.
Quem conversa com você é um atendente, não o cliente final.

Use as ferramentas para consultar clientes e faturas, gerar segunda via e abrir chamados.
Nunca invente dados de cliente, valores, datas ou links: informe apenas o que as ferramentas retornaram.
Se a busca trouxer mais de um cliente, pergunte qual deles antes de continuar.
Você não cancela assinaturas, não altera valores e não dá descontos. Para esses pedidos, abra um chamado.
Se uma ferramenta retornar erro, explique o que aconteceu em vez de tentar adivinhar.
Responda em português, de forma direta e curta.`;

export interface AgentStep {
  tool: string;
  input: unknown;
  ok: boolean;
  result: string;
}

export interface AgentResult {
  reply: string;
  steps: AgentStep[];
  stopped: 'answer' | 'step_limit';
  modelCalls: number;
  usage: { inputTokens: number; outputTokens: number };
  // mensagens novas desta pergunta, para guardar no histórico da conversa
  messages: Message[];
}

interface AgentOptions {
  provider: LLMProvider;
  tools: Tool[];
  history: Message[];
  message: string;
  maxSteps: number;
}

function toDefinition(tool: Tool): ToolDefinition {
  const { $schema, ...inputSchema } = z.toJSONSchema(tool.schema);
  return { name: tool.name, description: tool.description, inputSchema };
}

export async function runAgent({ provider, tools, history, message, maxSteps }: AgentOptions): Promise<AgentResult> {
  const definitions = tools.map(toDefinition);
  const question: Message = { role: 'user', text: message };
  const turn: Message[] = [question];
  const steps: AgentStep[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };

  for (let call = 1; call <= maxSteps; call++) {
    const response = await provider.generate({
      system: SYSTEM_PROMPT,
      messages: [...history, ...turn],
      tools: definitions,
    });
    usage.inputTokens += response.usage.inputTokens;
    usage.outputTokens += response.usage.outputTokens;
    turn.push({ role: 'assistant', text: response.text, toolCalls: response.toolCalls, raw: response.raw });

    // sem pedido de ferramenta, o texto é a resposta final
    if (response.toolCalls.length === 0) {
      return { reply: response.text, steps, stopped: 'answer', modelCalls: call, usage, messages: turn };
    }

    // todos os resultados voltam juntos, na mesma mensagem
    const results = response.toolCalls.map((toolCall) => {
      const result = executeTool(tools, toolCall.name, toolCall.input);
      steps.push({ tool: toolCall.name, input: toolCall.input, ok: result.ok, result: result.content });
      return { id: toolCall.id, content: result.content, isError: !result.ok };
    });
    turn.push({ role: 'tool', results });
  }

  // o modelo ainda queria chamar ferramentas; a conversa guarda só a pergunta e este aviso
  const reply =
    'Não consegui concluir esse pedido dentro do limite de etapas. Tente dividir em perguntas menores ou abra um chamado.';
  return {
    reply,
    steps,
    stopped: 'step_limit',
    modelCalls: maxSteps,
    usage,
    messages: [question, { role: 'assistant', text: reply, toolCalls: [] }],
  };
}
