export interface Cliente {
  id: string;
  nome: string;
  email: string;
  cpf: string;
  telefone: string;
}

export interface Assinatura {
  clienteId: string;
  plano: string;
  valorMensal: number;
  status: 'ativa' | 'suspensa' | 'cancelada';
  diaVencimento: number;
}

export type StatusFatura = 'paga' | 'aberta' | 'vencida';

export interface Fatura {
  id: string;
  clienteId: string;
  referencia: string;
  valor: number;
  vencimento: string;
  status: StatusFatura;
}

export interface Chamado {
  id: string;
  clienteId: string;
  assunto: string;
  descricao: string;
  prioridade: 'baixa' | 'normal' | 'alta';
  abertoEm: string;
}

// todos os dados são fictícios
const clientes: Cliente[] = [
  { id: 'cli_1', nome: 'Marina Duarte', email: 'marina.duarte@exemplo.com', cpf: '111.222.333-44', telefone: '(11) 90000-0001' },
  { id: 'cli_2', nome: 'Rafael Antunes', email: 'rafael.antunes@exemplo.com', cpf: '222.333.444-55', telefone: '(21) 90000-0002' },
  { id: 'cli_3', nome: 'Beatriz Sampaio', email: 'bia.sampaio@exemplo.com', cpf: '333.444.555-66', telefone: '(31) 90000-0003' },
  { id: 'cli_4', nome: 'Marina Lopes', email: 'marina.lopes@exemplo.com', cpf: '444.555.666-77', telefone: '(41) 90000-0004' },
];

const assinaturas: Assinatura[] = [
  { clienteId: 'cli_1', plano: 'Fibra 500', valorMensal: 119.9, status: 'ativa', diaVencimento: 10 },
  { clienteId: 'cli_2', plano: 'Fibra 300', valorMensal: 99.9, status: 'suspensa', diaVencimento: 5 },
  { clienteId: 'cli_3', plano: 'Fibra 700', valorMensal: 149.9, status: 'ativa', diaVencimento: 20 },
  { clienteId: 'cli_4', plano: 'Fibra 300', valorMensal: 99.9, status: 'cancelada', diaVencimento: 15 },
];

const faturas: Fatura[] = [
  { id: 'fat_101', clienteId: 'cli_1', referencia: '2026-09', valor: 119.9, vencimento: '2026-09-10', status: 'paga' },
  { id: 'fat_102', clienteId: 'cli_1', referencia: '2026-10', valor: 119.9, vencimento: '2026-10-10', status: 'paga' },
  { id: 'fat_103', clienteId: 'cli_1', referencia: '2026-11', valor: 119.9, vencimento: '2026-11-10', status: 'aberta' },
  { id: 'fat_201', clienteId: 'cli_2', referencia: '2026-09', valor: 99.9, vencimento: '2026-09-05', status: 'paga' },
  { id: 'fat_202', clienteId: 'cli_2', referencia: '2026-10', valor: 99.9, vencimento: '2026-10-05', status: 'vencida' },
  { id: 'fat_203', clienteId: 'cli_2', referencia: '2026-11', valor: 99.9, vencimento: '2026-11-05', status: 'vencida' },
  { id: 'fat_301', clienteId: 'cli_3', referencia: '2026-10', valor: 149.9, vencimento: '2026-10-20', status: 'paga' },
  { id: 'fat_302', clienteId: 'cli_3', referencia: '2026-11', valor: 149.9, vencimento: '2026-11-20', status: 'paga' },
  { id: 'fat_401', clienteId: 'cli_4', referencia: '2026-08', valor: 99.9, vencimento: '2026-08-15', status: 'paga' },
];

const onlyDigits = (value: string) => value.replace(/\D/g, '');
const normalize = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export class Database {
  private clientes = clientes.map((c) => ({ ...c }));
  private assinaturas = assinaturas.map((a) => ({ ...a }));
  private faturas = faturas.map((f) => ({ ...f }));
  private chamados: Chamado[] = [];

  // busca por e-mail, CPF ou parte do nome
  searchClientes(termo: string): Cliente[] {
    const text = normalize(termo);
    const digits = onlyDigits(termo);
    return this.clientes.filter((c) => {
      if (digits.length === 11) return onlyDigits(c.cpf) === digits;
      if (text.includes('@')) return c.email === text;
      return normalize(c.nome).includes(text);
    });
  }

  getCliente(id: string): Cliente | undefined {
    return this.clientes.find((c) => c.id === id);
  }

  getAssinatura(clienteId: string): Assinatura | undefined {
    return this.assinaturas.find((a) => a.clienteId === clienteId);
  }

  listFaturas(clienteId: string, status?: StatusFatura): Fatura[] {
    return this.faturas.filter((f) => f.clienteId === clienteId && (!status || f.status === status));
  }

  getFatura(id: string): Fatura | undefined {
    return this.faturas.find((f) => f.id === id);
  }

  createChamado(data: Omit<Chamado, 'id'>): Chamado {
    const chamado = { id: `cha_${this.chamados.length + 1}`, ...data };
    this.chamados.push(chamado);
    return chamado;
  }

  listChamados(): Chamado[] {
    return [...this.chamados];
  }
}
