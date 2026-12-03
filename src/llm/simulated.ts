import { LLMProvider, LLMRequest, LLMResponse, Message } from './types';

// Provedor de desenvolvimento: decide por regras fixas, sem chamar nenhum modelo.
// Entende pedidos simples sobre cliente, faturas, segunda via e chamado,
// o suficiente para rodar a aplicação e os testes sem chave.

interface DoneCall {
  name: string;
  content: string;
  isError: boolean;
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0 };
// sem modelo não há tokens de verdade; a conta usa a regra aproximada de 4 caracteres por token
const tokens = (value: unknown) => Math.ceil(JSON.stringify(value ?? '').length / 4);

const OFFENSES = ['idiota', 'imbecil', 'burro', 'otario', 'lixo', 'vagabund', 'golpista', 'vou te matar', 'vou acabar com voce'];

const plain = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const brDate = (iso: string) => iso.split('-').reverse().join('/');

function lastUserIndex(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return i;
  }
  return -1;
}

// junta cada chamada de ferramenta com o resultado que voltou para ela
function doneCalls(messages: Message[]): DoneCall[] {
  const names = new Map<string, string>();
  const calls: DoneCall[] = [];
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const call of message.toolCalls) names.set(call.id, call.name);
    }
    if (message.role === 'tool') {
      for (const result of message.results) {
        calls.push({ name: names.get(result.id) ?? '', content: result.content, isError: result.isError });
      }
    }
  }
  return calls;
}

function searchTerm(question: string): string | null {
  const email = question.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
  if (email) return email[0];
  const cpf = question.match(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/);
  if (cpf) return cpf[0];
  const name = question.match(/(?:cliente|d[aoe])\s+([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)*)/);
  return name ? name[1] : null;
}

export class SimulatedProvider implements LLMProvider {
  readonly name = 'simulado';
  private counter = 0;

  async generate(request: LLMRequest): Promise<LLMResponse> {
    const start = lastUserIndex(request.messages);
    const last = request.messages[start];
    const question = last?.role === 'user' ? last.text : '';

    const response = request.jsonSchema
      ? this.text(JSON.stringify(this.moderate(question)))
      : this.attend(question, request.messages.slice(0, start), request.messages.slice(start + 1));

    const sent = request.messages.map((message) => ({ ...message, raw: undefined }));
    return {
      ...response,
      usage: {
        inputTokens: tokens(request.system) + tokens(sent) + tokens(request.tools),
        outputTokens: tokens(response.text) + (response.toolCalls.length ? tokens(response.toolCalls) : 0),
      },
    };
  }

  private attend(question: string, history: Message[], turn: Message[]): LLMResponse {
    const calls = doneCalls(turn);
    const failed = calls.find((call) => call.isError);
    if (failed) return this.text(`Não consegui concluir: ${failed.content}.`);

    const find = (name: string) => calls.find((call) => call.name === name);
    const text = plain(question);
    const wantsCopy = /segunda via|2a via|reemit|novo boleto/.test(text);
    const wantsInvoices = wantsCopy || /fatura|boleto|cobranca|pagamento|deve|debito/.test(text);
    const wantsTicket = /chamado|cancel|reclama|contest|sem internet|sem sinal|problema|visita/.test(text);

    // o cliente vem da busca desta pergunta ou, sem ela, da última busca da conversa
    let search = find('buscar_cliente');
    if (!search) {
      const termo = searchTerm(question);
      if (termo) return this.call('buscar_cliente', { termo });
      search = doneCalls(history)
        .filter((call) => call.name === 'buscar_cliente' && !call.isError && JSON.parse(call.content).total === 1)
        .pop();
      if (!search) {
        return this.text(
          'Posso consultar clientes e faturas, gerar segunda via e abrir chamados. Informe o nome, o e-mail ou o CPF do cliente.',
        );
      }
    }

    const found = JSON.parse(search.content);
    if (found.total === 0) return this.text('Não encontrei nenhum cliente com esse dado. Confira o nome, o e-mail ou o CPF.');
    if (found.total > 1) {
      const options = found.clientes.map((c: any) => `${c.nome} (${c.email})`).join('; ');
      return this.text(`Encontrei mais de um cliente: ${options}. Qual deles? Informe o e-mail.`);
    }
    const cliente = found.clientes[0];

    const list = find('listar_faturas');
    if (wantsInvoices && !list) return this.call('listar_faturas', { cliente_id: cliente.id });

    const copy = find('segunda_via_fatura');
    if (wantsCopy && list && !copy) {
      const pending = JSON.parse(list.content).faturas.filter((f: any) => f.status !== 'paga');
      if (pending.length === 0) return this.text(`${cliente.nome} não tem faturas em aberto.`);
      return this.call('segunda_via_fatura', { fatura_id: pending[0].id });
    }

    const ticket = find('registrar_chamado');
    if (wantsTicket && !ticket) {
      return this.call('registrar_chamado', {
        cliente_id: cliente.id,
        assunto: 'Solicitação pelo atendimento',
        descricao: `Pedido registrado pelo atendente: ${question}`.slice(0, 500),
      });
    }

    const parts: string[] = [];
    if (copy) {
      const c = JSON.parse(copy.content);
      parts.push(
        `Segunda via da fatura ${c.referencia} de ${cliente.nome}: R$ ${c.valor}, vencimento em ${brDate(c.novo_vencimento)}. Link: ${c.link}`,
      );
    } else if (list) {
      const faturas = JSON.parse(list.content).faturas;
      const lines = faturas.map(
        (f: any) => `${f.referencia}: R$ ${f.valor.toFixed(2).replace('.', ',')}, vence em ${brDate(f.vencimento)}, ${f.status}`,
      );
      parts.push(faturas.length ? `Faturas de ${cliente.nome}:\n${lines.join('\n')}` : `${cliente.nome} não tem faturas.`);
    }
    if (ticket) {
      const t = JSON.parse(ticket.content);
      parts.push(`Chamado ${t.chamado_id} aberto para ${cliente.nome}, prioridade ${t.prioridade}.`);
    }
    if (parts.length === 0) {
      const plano = cliente.assinatura ? `plano ${cliente.assinatura.plano}, assinatura ${cliente.assinatura.status}` : 'sem assinatura';
      parts.push(`${cliente.nome} (${cliente.email}), ${plano}.`);
    }
    return this.text(parts.join('\n\n'));
  }

  private moderate(wrapped: string) {
    const comment = wrapped.replace(/<\/?comentario>/g, '').trim();
    const text = plain(comment);
    const letters = comment.replace(/[^a-zA-ZÀ-ú]/g, '');

    if (OFFENSES.some((word) => text.includes(word))) {
      return { decisao: 'bloqueado', motivo: 'Contém ofensa ou ameaça.' };
    }
    if (/https?:\/\/|www\./.test(text)) return { decisao: 'revisar', motivo: 'Contém link.' };
    if (/[\w.+-]+@[\w-]+\.\w+|\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\(?\d{2}\)?\s?9?\d{4}-?\d{4}/.test(comment)) {
      return { decisao: 'revisar', motivo: 'Pode conter dado pessoal.' };
    }
    if (letters.length >= 20 && letters === letters.toUpperCase()) {
      return { decisao: 'revisar', motivo: 'Texto todo em maiúsculas.' };
    }
    return { decisao: 'aprovado', motivo: 'Sem ofensa, link ou dado pessoal.' };
  }

  private text(text: string): LLMResponse {
    return { text, toolCalls: [], usage: NO_USAGE };
  }

  private call(name: string, input: unknown): LLMResponse {
    this.counter += 1;
    return { text: '', toolCalls: [{ id: `sim_${this.counter}`, name, input }], usage: NO_USAGE };
  }
}
