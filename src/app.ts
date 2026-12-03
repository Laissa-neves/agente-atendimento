import express, { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { runAgent } from './agent/loop';
import { Database } from './data/database';
import { LLMProvider, Message } from './llm/types';
import { Pricing } from './metrics/pricing';
import { RunLog, RunRecord, toRecord } from './metrics/runs';
import { moderateComment } from './moderation';
import { createTools } from './tools';

interface AppOptions {
  provider: LLMProvider;
  db: Database;
  maxSteps: number;
  // sem estes três, as execuções ficam só em memória e o custo sai zerado
  runs?: RunLog;
  model?: string;
  pricing?: Pricing;
}

const MAX_MESSAGE_LENGTH = 1000;
const MAX_TURNS = 10;
const MAX_SESSIONS = 200;

export function createApp({
  provider,
  db,
  maxSteps,
  runs = new RunLog(),
  model = provider.name,
  pricing = { inputPerMTok: 0, outputPerMTok: 0 },
}: AppOptions) {
  const app = express();
  const tools = createTools(db);
  // cada conversa guarda as mensagens das últimas perguntas, em memória
  const sessions = new Map<string, Message[][]>();

  app.use(express.json({ limit: '20kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (_req, res) => res.json({ status: 'ok', provider: provider.name }));

  app.post('/chat', async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) return res.status(400).json({ error: 'message é obrigatório' });
    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `message aceita até ${MAX_MESSAGE_LENGTH} caracteres` });
    }

    const requested = req.body?.sessionId;
    const sessionId = typeof requested === 'string' && sessions.has(requested) ? requested : randomUUID();
    const turns = sessions.get(sessionId) ?? [];

    const started = performance.now();
    const meta = () => ({
      source: 'chat' as const,
      provider: provider.name,
      model,
      question: message,
      latencyMs: performance.now() - started,
      pricing,
    });

    try {
      const result = await runAgent({ provider, tools, history: turns.flat(), message, maxSteps });
      const run = runs.add(toRecord(meta(), result));

      sessions.delete(sessionId);
      sessions.set(sessionId, [...turns, result.messages].slice(-MAX_TURNS));
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);

      res.json({
        sessionId,
        reply: result.reply,
        steps: result.steps,
        stopped: result.stopped,
        modelCalls: result.modelCalls,
        usage: result.usage,
        costUsd: run.costUsd,
        latencyMs: run.latencyMs,
      });
    } catch (error) {
      runs.add(toRecord(meta()));
      console.error('falha no agente:', error);
      res.status(502).json({ error: 'não foi possível consultar o modelo' });
    }
  });

  app.post('/moderation', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ error: 'text é obrigatório' });
    if (text.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `text aceita até ${MAX_MESSAGE_LENGTH} caracteres` });
    }

    try {
      res.json(await moderateComment(provider, text));
    } catch (error) {
      console.error('falha na moderação:', error);
      res.status(502).json({ error: 'não foi possível consultar o modelo' });
    }
  });

  app.get('/tickets', (_req, res) => res.json(db.listChamados()));

  const sourceOf = (value: unknown): RunRecord['source'] | undefined =>
    value === 'chat' || value === 'eval' ? value : undefined;

  app.get('/runs', (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? ''), 10) || 50, 1), 200);
    res.json(runs.list(limit, sourceOf(req.query.source)));
  });

  app.get('/metrics', (req, res) => res.json({ model, pricing, ...runs.summary(sourceOf(req.query.source)) }));

  // corpo que não é JSON válido e demais erros respondem em JSON, sem expor detalhes
  app.use((error: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (error.status === 400 || error.status === 413) {
      return res.status(error.status).json({ error: 'corpo da requisição inválido' });
    }
    console.error(error);
    res.status(500).json({ error: 'erro interno' });
  });

  return app;
}
