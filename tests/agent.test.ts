import { beforeEach, describe, expect, it } from 'vitest';
import { runAgent } from '../src/agent/loop';
import { Database } from '../src/data/database';
import { SimulatedProvider } from '../src/llm/simulated';
import { LLMProvider, Message } from '../src/llm/types';
import { createTools, Tool } from '../src/tools';
import { callTool, say, ScriptedProvider } from './helpers';

let db: Database;
let tools: Tool[];

beforeEach(() => {
  db = new Database();
  tools = createTools(db, () => new Date('2026-11-12T12:00:00Z'));
});

const ask = (provider: LLMProvider, message: string, history: Message[] = [], maxSteps = 6) =>
  runAgent({ provider, tools, history, message, maxSteps });

describe('loop do agente', () => {
  it('responde direto quando o modelo não pede ferramenta', async () => {
    const result = await ask(new ScriptedProvider([say('Olá!')]), 'oi');
    expect(result).toMatchObject({ reply: 'Olá!', steps: [], stopped: 'answer', modelCalls: 1 });
  });

  it('executa a ferramenta e devolve o resultado ao modelo', async () => {
    const provider = new ScriptedProvider([
      callTool('buscar_cliente', { termo: 'Beatriz' }),
      say('Beatriz Sampaio, plano Fibra 700.'),
    ]);
    const result = await ask(provider, 'quem é a Beatriz?');

    expect(result.reply).toBe('Beatriz Sampaio, plano Fibra 700.');
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({ tool: 'buscar_cliente', ok: true });

    const sent = provider.requests[1].messages.at(-1);
    expect(sent?.role).toBe('tool');
    if (sent?.role === 'tool') {
      expect(sent.results[0].id).toBe('call_1');
      expect(JSON.parse(sent.results[0].content).clientes[0].id).toBe('cli_3');
    }
  });

  it('devolve juntos os resultados de chamadas feitas na mesma resposta', async () => {
    const provider = new ScriptedProvider([
      {
        text: '',
        usage: { inputTokens: 1, outputTokens: 1 },
        toolCalls: [
          { id: 'a', name: 'listar_faturas', input: { cliente_id: 'cli_1' } },
          { id: 'b', name: 'listar_faturas', input: { cliente_id: 'cli_2' } },
        ],
      },
      say('pronto'),
    ]);
    await ask(provider, 'compare as faturas');

    const sent = provider.requests[1].messages.at(-1);
    expect(sent?.role === 'tool' && sent.results.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('para no limite de etapas quando o modelo não chega a uma resposta', async () => {
    const provider = new ScriptedProvider([callTool('buscar_cliente', { termo: 'Marina' })]);
    const result = await ask(provider, 'procure a Marina', [], 3);

    expect(result.stopped).toBe('step_limit');
    expect(result.modelCalls).toBe(3);
    expect(provider.requests).toHaveLength(3);
    expect(result.reply).toContain('limite de etapas');
    // o histórico fica só com a pergunta e o aviso, sem chamadas pela metade
    expect(result.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('informa o erro da ferramenta ao modelo e segue', async () => {
    const provider = new ScriptedProvider([
      callTool('segunda_via_fatura', { fatura_id: 'fat_101' }),
      say('Essa fatura já está paga.'),
    ]);
    const result = await ask(provider, 'segunda via da fat_101');

    expect(result.steps[0]).toMatchObject({ ok: false, result: 'a fatura fat_101 já está paga' });
    const sent = provider.requests[1].messages.at(-1);
    expect(sent?.role === 'tool' && sent.results[0].isError).toBe(true);
    expect(result.stopped).toBe('answer');
  });

  it('não executa nada quando o modelo manda argumentos inválidos', async () => {
    const provider = new ScriptedProvider([
      callTool('registrar_chamado', { cliente_id: 'cli_1', assunto: '', descricao: '' }),
      say('Preciso de mais detalhes.'),
    ]);
    const result = await ask(provider, 'abra um chamado');

    expect(result.steps[0].ok).toBe(false);
    expect(db.listChamados()).toHaveLength(0);
  });

  it('soma o uso de tokens de todas as chamadas', async () => {
    const provider = new ScriptedProvider([callTool('buscar_cliente', { termo: 'Rafael' }), say('ok')]);
    const result = await ask(provider, 'rafael');
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });
});

describe('agente com o provedor simulado', () => {
  it('encadeia busca, faturas e segunda via', async () => {
    const result = await ask(new SimulatedProvider(), 'Gere a segunda via da fatura de marina.duarte@exemplo.com');

    expect(result.steps.map((s) => s.tool)).toEqual(['buscar_cliente', 'listar_faturas', 'segunda_via_fatura']);
    expect(result.reply).toContain('15/11/2026');
    expect(result.reply).toContain('https://faturas.exemplo.com/2via/fat_103');
  });

  it('pede para escolher quando há mais de um cliente', async () => {
    const result = await ask(new SimulatedProvider(), 'Faturas da cliente Marina');
    expect(result.steps).toHaveLength(1);
    expect(result.reply).toContain('mais de um cliente');
  });

  it('usa o cliente da pergunta anterior da conversa', async () => {
    const provider = new SimulatedProvider();
    const first = await ask(provider, 'Dados do cliente Rafael Antunes');
    const second = await ask(provider, 'Abra um chamado, ele quer cancelar', first.messages);

    expect(second.steps.map((s) => s.tool)).toEqual(['registrar_chamado']);
    expect(db.listChamados()[0].clienteId).toBe('cli_2');
  });
});
