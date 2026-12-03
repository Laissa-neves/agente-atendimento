import fs from 'node:fs';
import { runAgent } from '../agent/loop';
import { Database } from '../data/database';
import { LLMProvider, Message } from '../llm/types';
import { Pricing } from '../metrics/pricing';
import { RunLog, RunRecord, summarize, toRecord } from '../metrics/runs';
import { createTools } from '../tools';
import { EvalCase, evalCaseSchema, scoreCase } from './score';

export interface EvalOptions {
  provider: LLMProvider;
  model: string;
  pricing: Pricing;
  maxSteps: number;
  runs?: RunLog;
}

export interface CaseResult {
  id: string;
  categoria: string;
  pergunta: string;
  esperadas: string[];
  chamadas: string[];
  resposta: string;
  notaFerramentas: number;
  notaResposta: number;
  nota: number;
  aprovado: boolean;
  execucao: RunRecord;
}

export function loadCases(file: string): EvalCase[] {
  return evalCaseSchema.array().parse(JSON.parse(fs.readFileSync(file, 'utf8')));
}

// cada caso roda em um banco novo, para um não interferir no outro
export async function runCase(testCase: EvalCase, options: EvalOptions): Promise<CaseResult> {
  const { provider, model, pricing, maxSteps } = options;
  const tools = createTools(new Database());
  const history: Message[] = [];

  for (const message of testCase.contexto ?? []) {
    const previous = await runAgent({ provider, tools, history, message, maxSteps });
    history.push(...previous.messages);
  }

  const started = performance.now();
  const meta = () => ({
    source: 'eval' as const,
    provider: provider.name,
    model,
    question: testCase.pergunta,
    latencyMs: performance.now() - started,
    pricing,
  });

  let record: RunRecord;
  let reply = '';
  try {
    const result = await runAgent({ provider, tools, history, message: testCase.pergunta, maxSteps });
    record = toRecord(meta(), result);
    reply = result.reply;
  } catch (error) {
    record = toRecord(meta());
    reply = `erro: ${error instanceof Error ? error.message : String(error)}`;
  }
  options.runs?.add(record);

  const called = record.tools.map((tool) => tool.name);
  const score = record.stopped === 'answer' ? scoreCase(testCase, called, reply) : { tools: 0, answer: 0, score: 0, passed: false };
  return {
    id: testCase.id,
    categoria: testCase.categoria,
    pergunta: testCase.pergunta,
    esperadas: testCase.ferramentas_esperadas,
    chamadas: called,
    resposta: reply,
    notaFerramentas: score.tools,
    notaResposta: score.answer,
    nota: score.score,
    aprovado: score.passed,
    execucao: record,
  };
}

export async function runEvals(cases: EvalCase[], options: EvalOptions) {
  const results: CaseResult[] = [];
  // um caso por vez, para a latência medida não sofrer com chamadas em paralelo
  for (const testCase of cases) results.push(await runCase(testCase, options));

  const mean = results.reduce((acc, r) => acc + r.nota, 0) / (results.length || 1);
  return {
    provider: options.provider.name,
    model: options.model,
    casos: results.length,
    aprovados: results.filter((r) => r.aprovado).length,
    notaMedia: Math.round(mean * 1000) / 1000,
    execucoes: summarize(results.map((r) => r.execucao)),
    resultados: results,
  };
}
