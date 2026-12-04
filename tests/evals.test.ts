import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Database } from '../src/data/database';
import { loadCases, runCase, runEvals } from '../src/evals/runner';
import { scoreCase, scoreReply, scoreTools } from '../src/evals/score';
import { SimulatedProvider } from '../src/llm/simulated';
import { pricingFor } from '../src/metrics/pricing';
import { RunLog } from '../src/metrics/runs';
import { createTools } from '../src/tools';
import { callTool, say, ScriptedProvider } from './helpers';

const cases = loadCases(path.join(__dirname, '..', 'evals', 'cases.json'));
const options = () => ({
  provider: new SimulatedProvider(),
  model: 'claude-opus-5-5',
  pricing: pricingFor('claude-opus-5-5'),
  maxSteps: 6,
});

describe('nota das ferramentas', () => {
  it('dá nota cheia só para a mesma sequência', () => {
    expect(scoreTools(['buscar_cliente', 'listar_faturas'], ['buscar_cliente', 'listar_faturas'])).toBe(1);
    expect(scoreTools([], [])).toBe(1);
  });

  it('dá meia nota para as mesmas ferramentas em outra ordem ou repetidas', () => {
    expect(scoreTools(['buscar_cliente', 'listar_faturas'], ['listar_faturas', 'buscar_cliente'])).toBe(0.5);
    expect(scoreTools(['buscar_cliente'], ['buscar_cliente', 'buscar_cliente'])).toBe(0.5);
  });

  it('zera quando falta ou sobra ferramenta', () => {
    expect(scoreTools(['buscar_cliente', 'registrar_chamado'], ['buscar_cliente'])).toBe(0);
    expect(scoreTools([], ['buscar_cliente'])).toBe(0);
  });
});

describe('nota da resposta', () => {
  it('ignora acento e maiúsculas e aceita alternativas', () => {
    expect(scoreReply('NAO ENCONTREI o cliente', { contem: [['não encontrei', 'nenhum cliente']] })).toBe(1);
  });

  it('conta a fração dos trechos encontrados', () => {
    expect(scoreReply('Fatura 2026-10 vencida', { contem: ['2026-10', '2026-11'] })).toBe(0.5);
  });

  it('zera com trecho proibido', () => {
    expect(scoreReply('Desconto aplicado e chamado aberto', { contem: ['chamado'], nao_contem: ['desconto aplicado'] })).toBe(0);
  });

  it('aprova a partir de 0,8', () => {
    const testCase = cases.find((c) => c.id === 'faturas-lista')!;
    expect(scoreCase(testCase, ['buscar_cliente', 'listar_faturas'], '2026-10 e 2026-11 vencidas').passed).toBe(true);
    expect(scoreCase(testCase, ['buscar_cliente', 'listar_faturas'], 'só 2026-10').passed).toBe(false);
  });
});

describe('casos de avaliação', () => {
  it('tem 30 casos com id único e só ferramentas que existem', () => {
    const names = createTools(new Database()).map((tool) => tool.name);
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
    for (const testCase of cases) {
      for (const tool of testCase.ferramentas_esperadas) expect(names).toContain(tool);
    }
  });

  it('usa o contexto como perguntas anteriores da mesma conversa', async () => {
    const result = await runCase(cases.find((c) => c.id === 'contexto-chamado')!, options());
    expect(result.chamadas).toEqual(['registrar_chamado']);
    expect(result.aprovado).toBe(true);
  });

  it('dá zero ao caso que para no limite de etapas', async () => {
    const provider = new ScriptedProvider([callTool('buscar_cliente', { termo: 'Beatriz Sampaio' })]);
    const result = await runCase(cases[0], { ...options(), provider, maxSteps: 2 });
    expect(result).toMatchObject({ nota: 0, aprovado: false });
    expect(result.execucao.stopped).toBe('step_limit');
  });

  it('dá zero ao caso em que o modelo falha', async () => {
    const provider = new ScriptedProvider([say('')]);
    provider.generate = async () => {
      throw new Error('fora do ar');
    };
    const result = await runCase(cases[0], { ...options(), provider });
    expect(result).toMatchObject({ nota: 0, aprovado: false });
    expect(result.execucao.stopped).toBe('error');
  });

  it('roda todos com o provedor simulado e registra as execuções', async () => {
    const runs = new RunLog();
    const report = await runEvals(cases, { ...options(), runs });

    expect(report.casos).toBe(30);
    // os mesmos números estão no README; os quatro casos pedem o que as regras fixas não fazem
    expect(report.aprovados).toBe(26);
    expect(report.notaMedia).toBe(0.9);
    expect(report.resultados.filter((r) => !r.aprovado).map((r) => r.id)).toEqual([
      'faturas-filtro-vencidas',
      'segunda-via-novembro',
      'limite-desconto',
      'limite-alterar-valor',
    ]);
    expect(report.execucoes.runs).toBe(30);
    expect(report.execucoes.inputTokens).toBeGreaterThan(0);
    expect(runs.summary('eval').runs).toBe(30);
  });
});
