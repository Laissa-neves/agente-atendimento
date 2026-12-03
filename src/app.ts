import express, { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { runAgent } from './agent/loop';
import { Database } from './data/database';
import { LLMProvider, Message } from './llm/types';
import { moderateComment } from './moderation';
import { createTools } from './tools';

interface AppOptions {
  provider: LLMProvider;
  db: Database;
  maxSteps: number;
}

const MAX_MESSAGE_LENGTH = 1000;
const MAX_TURNS = 10;
const MAX_SESSIONS = 200;

export function createApp({ provider, db, maxSteps }: AppOptions) {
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

    try {
      const result = await runAgent({ provider, tools, history: turns.flat(), message, maxSteps });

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
      });
    } catch (error) {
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
