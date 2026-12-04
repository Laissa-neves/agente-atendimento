import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Database } from '../src/data/database';
import { SimulatedProvider } from '../src/llm/simulated';
import { estimateCost, pricingFor } from '../src/metrics/pricing';
import { RunLog, RunRecord, summarize } from '../src/metrics/runs';
import { ScriptedProvider } from './helpers';

const record = (data: Partial<RunRecord>): RunRecord => ({
  id: 'run',
  at: '2026-12-01T12:00:00.000Z',
  source: 'chat',
  provider: 'simulado',
  model: 'claude-opus-5-5',
  question: 'pergunta',
  tools: [],
  modelCalls: 1,
  stopped: 'answer',
  inputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  latencyMs: 0,
  ...data,
});

describe('custo estimado', () => {
  it('calcula pelo preço por milhão de tokens', () => {
    const pricing = pricingFor('claude-opus-5-5');
    expect(estimateCost({ inputTokens: 1_000_000, outputTokens: 0 }, pricing)).toBe(4);
    expect(estimateCost({ inputTokens: 2_000, outputTokens: 500 }, pricing)).toBe(0.018);
  });

  it('aceita preço informado e zera modelo desconhecido', () => {
    expect(pricingFor('outro-modelo')).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
    expect(pricingFor('outro-modelo', { inputPerMTok: 1 })).toEqual({ inputPerMTok: 1, outputPerMTok: 0 });
  });
});

describe('resumo das execuções', () => {
  it('soma tokens e custo e conta as ferramentas', () => {
    const summary = summarize([
      record({ latencyMs: 100, inputTokens: 10, outputTokens: 5, costUsd: 0.001, tools: [{ name: 'buscar_cliente', ok: true }] }),
      record({
        latencyMs: 300,
        inputTokens: 30,
        outputTokens: 15,
        costUsd: 0.003,
        modelCalls: 3,
        tools: [
          { name: 'buscar_cliente', ok: true },
          { name: 'segunda_via_fatura', ok: false },
        ],
      }),
      record({ stopped: 'step_limit', latencyMs: 800, modelCalls: 6 }),
      record({ stopped: 'error', latencyMs: 50, modelCalls: 0 }),
    ]);

    expect(summary).toMatchObject({
      runs: 4,
      answered: 2,
      stepLimit: 1,
      errors: 1,
      avgLatencyMs: 313,
      p95LatencyMs: 800,
      avgModelCalls: 2.5,
      inputTokens: 40,
      outputTokens: 20,
      costUsd: 0.004,
      avgCostUsd: 0.001,
    });
    expect(summary.tools).toEqual([
      { name: 'buscar_cliente', calls: 2, errors: 0 },
      { name: 'segunda_via_fatura', calls: 1, errors: 1 },
    ]);
  });

  it('não quebra sem execuções', () => {
    expect(summarize([])).toMatchObject({ runs: 0, avgLatencyMs: 0, p95LatencyMs: 0, costUsd: 0 });
  });
});

describe('registro das execuções', () => {
  it('guarda só as mais recentes e filtra por origem', () => {
    const log = new RunLog(undefined, 2);
    log.add(record({ id: 'a' }));
    log.add(record({ id: 'b', source: 'eval' }));
    log.add(record({ id: 'c' }));

    expect(log.list().map((r) => r.id)).toEqual(['c', 'b']);
    expect(log.list(10, 'eval').map((r) => r.id)).toEqual(['b']);
    expect(log.summary('chat').runs).toBe(1);
  });

  it('grava em arquivo e recarrega ao iniciar', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runs-')), 'pasta', 'execucoes.jsonl');
    new RunLog(file).add(record({ id: 'a' }));
    fs.appendFileSync(file, 'linha quebrada\n{}\n');
    new RunLog(file).add(record({ id: 'b' }));

    expect(new RunLog(file).list().map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('enxerga o que outro processo gravou no mesmo arquivo', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runs-')), 'execucoes.jsonl');
    const server = new RunLog(file);
    server.add(record({ id: 'a' }));

    fs.appendFileSync(file, `${JSON.stringify(record({ id: 'b', source: 'eval' }))}\n`);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));

    expect(server.list().map((r) => r.id)).toEqual(['b', 'a']);
    expect(server.summary('eval').runs).toBe(1);
  });
});

describe('GET /runs e /metrics', () => {
  const build = () =>
    createApp({
      provider: new SimulatedProvider(),
      db: new Database(),
      maxSteps: 6,
      model: 'claude-opus-5-5',
      pricing: pricingFor('claude-opus-5-5'),
    });

  it('registra cada pergunta com ferramentas, tokens, custo e latência', async () => {
    const app = build();
    const chat = await request(app).post('/chat').send({ message: 'Gere a segunda via da fatura de marina.duarte@exemplo.com' });
    expect(chat.body.costUsd).toBeGreaterThan(0);
    expect(chat.body.latencyMs).toBeGreaterThanOrEqual(0);

    const runs = await request(app).get('/runs');
    expect(runs.body).toHaveLength(1);
    expect(runs.body[0]).toMatchObject({
      source: 'chat',
      provider: 'simulado',
      stopped: 'answer',
      modelCalls: 4,
      tools: [
        { name: 'buscar_cliente', ok: true },
        { name: 'listar_faturas', ok: true },
        { name: 'segunda_via_fatura', ok: true },
      ],
    });
    expect(runs.body[0].inputTokens).toBeGreaterThan(0);
    expect(runs.body[0].costUsd).toBe(chat.body.costUsd);

    const metrics = await request(app).get('/metrics');
    expect(metrics.body).toMatchObject({ runs: 1, answered: 1, model: 'claude-opus-5-5' });
    expect(metrics.body.tools).toHaveLength(3);
    expect((await request(app).get('/metrics?source=eval')).body.runs).toBe(0);
  });

  it('registra a execução que falhou no modelo', async () => {
    const provider = new ScriptedProvider([]);
    provider.generate = async () => {
      throw new Error('fora do ar');
    };
    const app = createApp({ provider, db: new Database(), maxSteps: 6 });

    expect((await request(app).post('/chat').send({ message: 'oi' })).status).toBe(502);
    expect((await request(app).get('/runs')).body[0]).toMatchObject({ stopped: 'error', modelCalls: 0, costUsd: 0 });
  });
});
