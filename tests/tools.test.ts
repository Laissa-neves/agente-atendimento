import { beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../src/data/database';
import { createTools, executeTool, Tool } from '../src/tools';

let db: Database;
let tools: Tool[];

beforeEach(() => {
  db = new Database();
  tools = createTools(db, () => new Date('2026-11-12T12:00:00Z'));
});

const run = (name: string, input: unknown) => {
  const result = executeTool(tools, name, input);
  return { ok: result.ok, data: result.ok ? JSON.parse(result.content) : result.content };
};

describe('buscar_cliente', () => {
  it('encontra por e-mail e traz a assinatura', () => {
    const { data } = run('buscar_cliente', { termo: 'rafael.antunes@exemplo.com' });
    expect(data.total).toBe(1);
    expect(data.clientes[0].assinatura.status).toBe('suspensa');
  });

  it('encontra por CPF com ou sem pontuação', () => {
    expect(run('buscar_cliente', { termo: '33344455566' }).data.clientes[0].nome).toBe('Beatriz Sampaio');
    expect(run('buscar_cliente', { termo: '333.444.555-66' }).data.total).toBe(1);
  });

  it('traz todos os clientes que têm o mesmo nome', () => {
    expect(run('buscar_cliente', { termo: 'marina' }).data.total).toBe(2);
  });

  it('recusa termo curto demais', () => {
    const result = run('buscar_cliente', { termo: 'a' });
    expect(result.ok).toBe(false);
    expect(result.data).toContain('entrada inválida');
  });
});

describe('listar_faturas', () => {
  it('filtra por status', () => {
    const { data } = run('listar_faturas', { cliente_id: 'cli_2', status: 'vencida' });
    expect(data.faturas.map((f: { id: string }) => f.id)).toEqual(['fat_202', 'fat_203']);
  });

  it('recusa id fora do formato e cliente que não existe', () => {
    expect(run('listar_faturas', { cliente_id: '1 OR 1=1' }).ok).toBe(false);
    expect(run('listar_faturas', { cliente_id: 'cli_99' }).data).toContain('não encontrado');
  });
});

describe('segunda_via_fatura', () => {
  it('gera a segunda via com vencimento em 3 dias', () => {
    const { data } = run('segunda_via_fatura', { fatura_id: 'fat_103' });
    expect(data.novo_vencimento).toBe('2026-11-15');
    expect(data.valor).toBe('119,90');
  });

  it('não gera para fatura paga', () => {
    const result = run('segunda_via_fatura', { fatura_id: 'fat_101' });
    expect(result.ok).toBe(false);
    expect(result.data).toContain('já está paga');
  });
});

describe('registrar_chamado', () => {
  it('abre o chamado com prioridade normal por padrão', () => {
    const { data } = run('registrar_chamado', {
      cliente_id: 'cli_3',
      assunto: 'Sem internet',
      descricao: 'Cliente sem conexão desde ontem à noite.',
    });
    expect(data).toEqual({ chamado_id: 'cha_1', prioridade: 'normal' });
    expect(db.listChamados()).toHaveLength(1);
  });

  it('não abre chamado com campos faltando', () => {
    expect(run('registrar_chamado', { cliente_id: 'cli_3' }).ok).toBe(false);
    expect(db.listChamados()).toHaveLength(0);
  });
});

it('devolve erro para ferramenta que não existe', () => {
  expect(run('apagar_cliente', { cliente_id: 'cli_1' })).toEqual({
    ok: false,
    data: 'ferramenta desconhecida: apagar_cliente',
  });
});
