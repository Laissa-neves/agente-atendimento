import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AgentResult } from '../agent/loop';
import { estimateCost, Pricing } from './pricing';

// o arquivo pode ter sido editado à mão ou escrito por outra versão; só entra o que tem este formato
const runRecordSchema = z.object({
  id: z.string(),
  at: z.string(),
  source: z.enum(['chat', 'eval']),
  provider: z.string(),
  model: z.string(),
  question: z.string(),
  tools: z.array(z.object({ name: z.string(), ok: z.boolean() })),
  modelCalls: z.number(),
  stopped: z.enum(['answer', 'step_limit', 'error']),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number(),
  latencyMs: z.number(),
});

export type RunRecord = z.infer<typeof runRecordSchema>;

export interface RunSummary {
  runs: number;
  answered: number;
  stepLimit: number;
  errors: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgModelCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  avgCostUsd: number;
  tools: { name: string; calls: number; errors: number }[];
}

interface RunMeta {
  source: RunRecord['source'];
  provider: string;
  model: string;
  question: string;
  latencyMs: number;
  pricing: Pricing;
}

const round = (value: number, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

// monta o registro de uma execução; sem resultado, a execução falhou antes de responder
export function toRecord(meta: RunMeta, result?: AgentResult): RunRecord {
  const usage = result?.usage ?? { inputTokens: 0, outputTokens: 0 };
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    source: meta.source,
    provider: meta.provider,
    model: meta.model,
    question: meta.question.slice(0, 200),
    tools: (result?.steps ?? []).map((step) => ({ name: step.tool, ok: step.ok })),
    modelCalls: result?.modelCalls ?? 0,
    stopped: result?.stopped ?? 'error',
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: estimateCost(usage, meta.pricing),
    latencyMs: round(meta.latencyMs),
  };
}

export function summarize(records: RunRecord[]): RunSummary {
  const total = records.length;
  const sum = (pick: (r: RunRecord) => number) => records.reduce((acc, r) => acc + pick(r), 0);
  const latencies = records.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p95 = total ? latencies[Math.min(total - 1, Math.ceil(total * 0.95) - 1)] : 0;

  const tools = new Map<string, { calls: number; errors: number }>();
  for (const record of records) {
    for (const tool of record.tools) {
      const entry = tools.get(tool.name) ?? { calls: 0, errors: 0 };
      entry.calls += 1;
      if (!tool.ok) entry.errors += 1;
      tools.set(tool.name, entry);
    }
  }

  const cost = sum((r) => r.costUsd);
  return {
    runs: total,
    answered: records.filter((r) => r.stopped === 'answer').length,
    stepLimit: records.filter((r) => r.stopped === 'step_limit').length,
    errors: records.filter((r) => r.stopped === 'error').length,
    avgLatencyMs: total ? round(sum((r) => r.latencyMs) / total) : 0,
    p95LatencyMs: p95,
    avgModelCalls: total ? round(sum((r) => r.modelCalls) / total, 2) : 0,
    inputTokens: sum((r) => r.inputTokens),
    outputTokens: sum((r) => r.outputTokens),
    costUsd: round(cost, 6),
    avgCostUsd: total ? round(cost / total, 6) : 0,
    tools: [...tools.entries()]
      .map(([name, entry]) => ({ name, ...entry }))
      .sort((a, b) => b.calls - a.calls),
  };
}

// guarda as últimas execuções em memória e, com arquivo configurado, uma linha de JSON por execução
export class RunLog {
  private records: RunRecord[] = [];
  private loadedAt = 0;

  constructor(
    private file?: string,
    private limit = 500,
  ) {
    this.reload();
  }

  // o npm run eval grava no mesmo arquivo em outro processo; relê quando o arquivo muda
  private reload(): void {
    if (!this.file || !fs.existsSync(this.file)) return;
    const changedAt = fs.statSync(this.file).mtimeMs;
    if (changedAt === this.loadedAt) return;

    const records: RunRecord[] = [];
    for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const parsed = runRecordSchema.safeParse(JSON.parse(line));
        if (parsed.success) records.push(parsed.data);
      } catch {
        // linha corrompida não impede a leitura das outras
      }
    }
    this.records = records.slice(-this.limit);
    this.loadedAt = changedAt;
  }

  add(record: RunRecord): RunRecord {
    this.reload();
    this.records.push(record);
    if (this.records.length > this.limit) this.records.shift();
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, `${JSON.stringify(record)}\n`);
      this.loadedAt = fs.statSync(this.file).mtimeMs;
    }
    return record;
  }

  // mais recentes primeiro
  list(limit = 50, source?: RunRecord['source']): RunRecord[] {
    this.reload();
    const filtered = source ? this.records.filter((r) => r.source === source) : this.records;
    return filtered.slice(-limit).reverse();
  }

  summary(source?: RunRecord['source']): RunSummary {
    this.reload();
    return summarize(source ? this.records.filter((r) => r.source === source) : this.records);
  }
}
