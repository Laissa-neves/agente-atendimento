import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Database } from '../src/data/database';
import { SimulatedProvider } from '../src/llm/simulated';
import { LLMProvider } from '../src/llm/types';

const build = (provider: LLMProvider = new SimulatedProvider()) =>
  createApp({ provider, db: new Database(), maxSteps: 6 });

describe('POST /chat', () => {
  it('responde e mostra as ferramentas usadas', async () => {
    const response = await request(build())
      .post('/chat')
      .send({ message: 'Quais são as faturas do cliente Rafael Antunes?' });

    expect(response.status).toBe(200);
    expect(response.body.sessionId).toBeTruthy();
    expect(response.body.steps.map((s: { tool: string }) => s.tool)).toEqual(['buscar_cliente', 'listar_faturas']);
    expect(response.body.reply).toContain('2026-10: R$ 99,90');
  });

  it('mantém o contexto entre as mensagens da mesma conversa', async () => {
    const app = build();
    const first = await request(app).post('/chat').send({ message: 'Dados da cliente Beatriz Sampaio' });
    const second = await request(app)
      .post('/chat')
      .send({ sessionId: first.body.sessionId, message: 'Abra um chamado, ela está sem internet' });

    expect(second.body.sessionId).toBe(first.body.sessionId);
    expect(second.body.reply).toContain('Chamado cha_1 aberto para Beatriz Sampaio');

    const tickets = await request(app).get('/tickets');
    expect(tickets.body).toHaveLength(1);
  });

  it('recusa mensagem vazia ou longa demais', async () => {
    const app = build();
    expect((await request(app).post('/chat').send({})).status).toBe(400);
    expect((await request(app).post('/chat').send({ message: 'a'.repeat(1001) })).status).toBe(400);
  });

  it('responde em JSON quando o corpo não é JSON válido', async () => {
    const response = await request(build()).post('/chat').set('Content-Type', 'application/json').send('{quebrado');
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'corpo da requisição inválido' });
  });

  it('devolve 502 quando o provedor falha', async () => {
    const broken: LLMProvider = {
      name: 'quebrado',
      generate: async () => {
        throw new Error('fora do ar');
      },
    };
    const response = await request(build(broken)).post('/chat').send({ message: 'oi' });
    expect(response.status).toBe(502);
  });
});

describe('POST /moderation', () => {
  it('classifica o comentário', async () => {
    const response = await request(build()).post('/moderation').send({ text: 'Instalação rápida, recomendo.' });
    expect(response.body).toEqual({ decisao: 'aprovado', motivo: 'Sem ofensa, link ou dado pessoal.' });
  });

  it('exige o texto', async () => {
    expect((await request(build()).post('/moderation').send({ text: '  ' })).status).toBe(400);
  });
});
