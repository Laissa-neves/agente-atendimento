import 'dotenv/config';

function int(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isNaN(value) ? fallback : value;
}

export const config = {
  port: int('PORT', 3000),
  provider: process.env.LLM_PROVIDER === 'anthropic' ? 'anthropic' : 'simulado',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  maxTokens: int('MAX_TOKENS', 16000),
  maxSteps: int('MAX_STEPS', 6),
};
