import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { AnthropicProvider } from '../llm/anthropic';
import { SimulatedProvider } from '../llm/simulated';
import { pricingFor } from '../metrics/pricing';
import { RunLog } from '../metrics/runs';
import { loadCases, runEvals } from './runner';

const root = path.join(__dirname, '..', '..');

async function main() {
  const provider =
    config.provider === 'anthropic'
      ? new AnthropicProvider(config.anthropicModel, config.maxTokens)
      : new SimulatedProvider();

  const report = await runEvals(loadCases(path.join(root, 'evals', 'cases.json')), {
    provider,
    model: config.anthropicModel,
    pricing: pricingFor(config.anthropicModel, config.priceOverride),
    maxSteps: config.maxSteps,
    runs: new RunLog(config.runsFile || undefined),
  });

  for (const r of report.resultados) {
    const mark = r.aprovado ? 'ok   ' : 'FALHA';
    console.log(`${mark} ${r.nota.toFixed(2)}  ${r.id.padEnd(28)} ${r.chamadas.join(' > ') || '(sem ferramenta)'}`);
    if (!r.aprovado) {
      console.log(`           esperado: ${r.esperadas.join(' > ') || '(sem ferramenta)'}`);
      console.log(`           resposta: ${r.resposta.replace(/\s+/g, ' ').slice(0, 160)}`);
    }
  }

  const { execucoes } = report;
  console.log('');
  console.log(`provedor: ${report.provider}${report.provider === 'anthropic' ? ` (${report.model})` : ''}`);
  console.log(`aprovados: ${report.aprovados} de ${report.casos}   nota média: ${report.notaMedia.toFixed(3)}`);
  console.log(
    `tokens: ${execucoes.inputTokens} de entrada, ${execucoes.outputTokens} de saída   custo estimado: US$ ${execucoes.costUsd.toFixed(4)}`,
  );
  console.log(`latência: média ${execucoes.avgLatencyMs} ms, p95 ${execucoes.p95LatencyMs} ms`);

  const out = path.join(root, 'evals', 'resultados');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'ultimo.json'), JSON.stringify({ em: new Date().toISOString(), ...report }, null, 2));

  const min = Number.parseFloat(process.env.EVAL_MIN ?? '') || 0.8;
  if (report.notaMedia < min) {
    console.error(`nota média abaixo do mínimo de ${min}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
