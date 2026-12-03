import { createApp } from './app';
import { config } from './config';
import { Database } from './data/database';
import { AnthropicProvider } from './llm/anthropic';
import { SimulatedProvider } from './llm/simulated';
import { pricingFor } from './metrics/pricing';
import { RunLog } from './metrics/runs';

const provider =
  config.provider === 'anthropic'
    ? new AnthropicProvider(config.anthropicModel, config.maxTokens)
    : new SimulatedProvider();

const app = createApp({
  provider,
  db: new Database(),
  maxSteps: config.maxSteps,
  runs: new RunLog(config.runsFile || undefined),
  model: config.anthropicModel,
  pricing: pricingFor(config.anthropicModel, config.priceOverride),
});

app.listen(config.port, () => {
  const mode = config.provider === 'anthropic' ? `Anthropic, ${config.anthropicModel}` : 'modelo simulado';
  console.log(`atendimento na porta ${config.port} (${mode})`);
});
