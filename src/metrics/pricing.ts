// preço em dólar por milhão de tokens
export interface Pricing {
  inputPerMTok: number;
  outputPerMTok: number;
}

// tabela pública da Anthropic na data em que o projeto foi escrito; confira antes de confiar no valor
const TABLE: Record<string, Pricing> = {
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
};

export function pricingFor(model: string, override: Partial<Pricing> = {}): Pricing {
  const known = TABLE[model] ?? { inputPerMTok: 0, outputPerMTok: 0 };
  return {
    inputPerMTok: override.inputPerMTok ?? known.inputPerMTok,
    outputPerMTok: override.outputPerMTok ?? known.outputPerMTok,
  };
}

export function estimateCost(usage: { inputTokens: number; outputTokens: number }, pricing: Pricing): number {
  const cost = (usage.inputTokens * pricing.inputPerMTok + usage.outputTokens * pricing.outputPerMTok) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
