import { createApp } from './app';
import { config } from './config';
import { Database } from './data/database';
import { AnthropicProvider } from './llm/anthropic';
import { SimulatedProvider } from './llm/simulated';

const provider =
  config.provider === 'anthropic'
    ? new AnthropicProvider(config.anthropicModel, config.maxTokens)
    : new SimulatedProvider();

const app = createApp({ provider, db: new Database(), maxSteps: config.maxSteps });

app.listen(config.port, () => {
  const mode = config.provider === 'anthropic' ? `Anthropic, ${config.anthropicModel}` : 'modelo simulado';
  console.log(`atendimento na porta ${config.port} (${mode})`);
});
