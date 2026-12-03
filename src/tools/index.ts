import { z } from 'zod';
import { Database } from '../data/database';

export interface Tool {
  name: string;
  description: string;
  schema: z.ZodObject;
  run: (input: any) => unknown;
}

export interface ToolResult {
  ok: boolean;
  content: string;
}

// erro esperado de regra de negócio; a mensagem volta para o modelo
export class ToolError extends Error {}

const money = (value: number) => value.toFixed(2).replace('.', ',');

export function createTools(db: Database, now: () => Date = () => new Date()): Tool[] {
  const requireCliente = (id: string) => {
    const cliente = db.getCliente(id);
    if (!cliente) throw new ToolError(`cliente ${id} não encontrado`);
    return cliente;
  };

  return [
    {
      name: 'buscar_cliente',
      description:
        'Busca clientes pelo nome (ou parte dele), e-mail ou CPF. Retorna os dados de cadastro e a assinatura de cada um. Use antes das outras ferramentas para obter o id do cliente.',
      schema: z.object({
        termo: z.string().trim().min(3).max(80).describe('Nome, e-mail ou CPF do cliente'),
      }),
      run: ({ termo }: { termo: string }) => {
        const found = db.searchClientes(termo).slice(0, 5);
        return {
          total: found.length,
          clientes: found.map((c) => ({ ...c, assinatura: db.getAssinatura(c.id) ?? null })),
        };
      },
    },
    {
      name: 'listar_faturas',
      description: 'Lista as faturas de um cliente, da mais antiga para a mais recente. Pode filtrar por status.',
      schema: z.object({
        cliente_id: z.string().regex(/^cli_\d+$/).describe('Id retornado por buscar_cliente'),
        status: z.enum(['paga', 'aberta', 'vencida']).optional(),
      }),
      run: ({ cliente_id, status }: { cliente_id: string; status?: 'paga' | 'aberta' | 'vencida' }) => {
        requireCliente(cliente_id);
        return { faturas: db.listFaturas(cliente_id, status) };
      },
    },
    {
      name: 'segunda_via_fatura',
      description:
        'Gera a segunda via de uma fatura aberta ou vencida, com novo vencimento em 3 dias. Não funciona para fatura paga.',
      schema: z.object({
        fatura_id: z.string().regex(/^fat_\d+$/).describe('Id retornado por listar_faturas'),
      }),
      run: ({ fatura_id }: { fatura_id: string }) => {
        const fatura = db.getFatura(fatura_id);
        if (!fatura) throw new ToolError(`fatura ${fatura_id} não encontrada`);
        if (fatura.status === 'paga') throw new ToolError(`a fatura ${fatura_id} já está paga`);

        const vencimento = new Date(now().getTime() + 3 * 24 * 60 * 60 * 1000);
        return {
          fatura_id,
          referencia: fatura.referencia,
          valor: money(fatura.valor),
          novo_vencimento: vencimento.toISOString().slice(0, 10),
          link: `https://faturas.exemplo.com/2via/${fatura_id}`,
        };
      },
    },
    {
      name: 'registrar_chamado',
      description:
        'Abre um chamado para a equipe de suporte. Use quando o pedido não puder ser resolvido com as outras ferramentas, como cancelamento, contestação de valor ou problema técnico.',
      schema: z.object({
        cliente_id: z.string().regex(/^cli_\d+$/),
        assunto: z.string().trim().min(3).max(80),
        descricao: z.string().trim().min(10).max(500),
        prioridade: z.enum(['baixa', 'normal', 'alta']).optional(),
      }),
      run: (input: { cliente_id: string; assunto: string; descricao: string; prioridade?: 'baixa' | 'normal' | 'alta' }) => {
        requireCliente(input.cliente_id);
        const chamado = db.createChamado({
          clienteId: input.cliente_id,
          assunto: input.assunto,
          descricao: input.descricao,
          prioridade: input.prioridade ?? 'normal',
          abertoEm: now().toISOString(),
        });
        return { chamado_id: chamado.id, prioridade: chamado.prioridade };
      },
    },
  ];
}

// o modelo pode pedir uma ferramenta que não existe ou mandar argumentos errados;
// nos dois casos o erro volta como resultado, e ele decide o que fazer
export function executeTool(tools: Tool[], name: string, input: unknown): ToolResult {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { ok: false, content: `ferramenta desconhecida: ${name}` };

  const parsed = tool.schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'entrada'}: ${i.message}`);
    return { ok: false, content: `entrada inválida (${issues.join('; ')})` };
  }

  try {
    return { ok: true, content: JSON.stringify(tool.run(parsed.data)) };
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, content: error.message };
    console.error(`falha na ferramenta ${name}:`, error);
    return { ok: false, content: 'erro interno ao executar a ferramenta' };
  }
}
