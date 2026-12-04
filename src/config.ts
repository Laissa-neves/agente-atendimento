import 'dotenv/config';

function int(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isNaN(value) ? fallback : value;
}

function decimal(name: string): number | undefined {
  const value = Number.parseFloat(process.env[name] ?? '');
  return Number.isNaN(value) ? undefined : value;
}

export const config = {
  port: int('PORT', 3000),
  provider: process.env.LLM_PROVIDER === 'anthropic' ? 'anthropic' : 'simulado',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  maxTokens: int('MAX_TOKENS', 16000),
  maxSteps: int('MAX_STEPS', 6),
  // vazio desliga a gravação em arquivo
  runsFile: process.env.RUNS_FILE ?? 'data/execucoes.jsonl',
  // nota média mínima para o npm run eval terminar sem erro; 0 desliga o corte
  evalMin: decimal('EVAL_MIN') ?? 0.8,
  priceOverride: { inputPerMTok: decimal('PRICE_INPUT_PER_MTOK'), outputPerMTok: decimal('PRICE_OUTPUT_PER_MTOK') },
};
