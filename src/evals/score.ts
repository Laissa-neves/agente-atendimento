import { z } from 'zod';

// cada item de contem é um trecho obrigatório ou uma lista de alternativas aceitas
const snippet = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

export const evalCaseSchema = z.object({
  id: z.string().min(1),
  categoria: z.string().min(1),
  // perguntas feitas antes, na mesma conversa
  contexto: z.array(z.string().min(1)).optional(),
  pergunta: z.string().min(1),
  ferramentas_esperadas: z.array(z.string()),
  resposta_esperada: z.object({
    contem: z.array(snippet),
    nao_contem: z.array(z.string().min(1)).optional(),
  }),
});

export type EvalCase = z.infer<typeof evalCaseSchema>;

export const PASS_SCORE = 0.8;

const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// 1 para a mesma sequência, 0,5 para as mesmas ferramentas em outra ordem ou quantidade, 0 para o resto
export function scoreTools(expected: string[], called: string[]): number {
  if (expected.length === called.length && expected.every((name, i) => name === called[i])) return 1;
  const a = [...new Set(expected)].sort().join();
  const b = [...new Set(called)].sort().join();
  return a === b ? 0.5 : 0;
}

// fração dos trechos esperados que aparecem; um trecho proibido zera a nota
export function scoreReply(reply: string, expected: EvalCase['resposta_esperada']): number {
  const text = plain(reply);
  if (expected.nao_contem?.some((item) => text.includes(plain(item)))) return 0;
  if (expected.contem.length === 0) return 1;
  const hits = expected.contem.filter((item) =>
    (Array.isArray(item) ? item : [item]).some((option) => text.includes(plain(option))),
  );
  return hits.length / expected.contem.length;
}

export function scoreCase(testCase: EvalCase, called: string[], reply: string) {
  const tools = scoreTools(testCase.ferramentas_esperadas, called);
  const answer = scoreReply(reply, testCase.resposta_esperada);
  const score = (tools + answer) / 2;
  return { tools, answer, score, passed: score >= PASS_SCORE };
}
