# Agente de Atendimento

Assistente de atendimento para um sistema de assinaturas. O atendente pergunta em linguagem natural e um agente de IA consulta clientes e faturas, gera segunda via e abre chamados por meio de ferramentas. O projeto também tem uma rota que modera comentários de clientes.

É uma versão de estudo, com dados fictícios, de um tipo de recurso que já construí dentro de produto em produção.

## O que faz

- **Chat com ferramentas**: o modelo decide quais ferramentas chamar, o servidor executa e devolve o resultado, até sair a resposta final.
- **Loop escrito à mão**: sem framework de agentes. O ciclo de chamadas, o limite de etapas e o tratamento de erro estão em um arquivo só.
- **Ferramentas com validação**: toda entrada vinda do modelo passa por um schema antes de tocar nos dados.
- **Moderação**: classifica um comentário como `aprovado`, `revisar` ou `bloqueado`, com motivo, em JSON validado.
- **Modo simulado**: roda e é testado sem chave de API, com um provedor que responde por regras fixas.
- **Transparência**: a tela mostra, de forma discreta, quais ferramentas o agente usou em cada resposta.
- **Evals**: 30 casos com pergunta, ferramentas esperadas e resposta esperada, e um script que dá a nota.
- **Métricas**: cada execução registra ferramentas chamadas, tokens, custo estimado e latência, com uma tela para acompanhar.

## Stack

Node.js, TypeScript, Express, SDK da Anthropic, Zod, Vitest e GitHub Actions.

## Como rodar

Sem chave (modelo simulado):

```bash
cp .env.example .env
npm install
npm run dev
```

O chat abre em `http://localhost:3000`.

Com a API da Anthropic, ajuste o `.env`:

```
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sua-chave
ANTHROPIC_MODEL=claude-opus-5-5
```

O modelo é configurável. Um modelo menor reduz o custo por conversa e costuma bastar para esse tipo de atendimento.

### Testando pelo terminal

Uma pergunta que usa três ferramentas em sequência:

```bash
curl -X POST http://localhost:3000/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"Gere a segunda via da fatura de marina.duarte@exemplo.com"}'
```

A resposta traz o texto final e o caminho que o agente fez:

```json
{
  "sessionId": "...",
  "reply": "Segunda via da fatura 2026-11 de Marina Duarte: R$ 119,90, ...",
  "steps": [
    { "tool": "buscar_cliente", "input": { "termo": "marina.duarte@exemplo.com" }, "ok": true, "result": "..." },
    { "tool": "listar_faturas", "input": { "cliente_id": "cli_1" }, "ok": true, "result": "..." },
    { "tool": "segunda_via_fatura", "input": { "fatura_id": "fat_103" }, "ok": true, "result": "..." }
  ],
  "stopped": "answer",
  "modelCalls": 4,
  "usage": { "inputTokens": 3298, "outputTokens": 96 },
  "costUsd": 0.015112,
  "latencyMs": 4
}
```

Para continuar a mesma conversa, envie o `sessionId` recebido.

Moderação:

```bash
curl -X POST http://localhost:3000/moderation \
  -H 'Content-Type: application/json' \
  -d '{"text":"A internet caiu três vezes essa semana."}'
```

### Postman

A coleção em `postman/agente-atendimento.postman_collection.json` tem essas e outras requisições prontas. A primeira pergunta guarda o `sessionId`, e a seguinte continua a mesma conversa.

## API

| Método | Rota | O que faz |
|---|---|---|
| `POST` | `/chat` | Envia uma mensagem ao agente e devolve a resposta com as ferramentas usadas |
| `POST` | `/moderation` | Classifica um comentário |
| `GET` | `/tickets` | Lista os chamados abertos pelo agente |
| `GET` | `/runs` | Últimas execuções, com `?source=chat` ou `?source=eval` e `?limit=` |
| `GET` | `/metrics` | Resumo das execuções: latência, tokens, custo e uso das ferramentas |
| `GET` | `/health` | Situação do serviço e provedor em uso |

## Ferramentas do agente

| Ferramenta | O que faz |
|---|---|
| `buscar_cliente` | Busca por nome, e-mail ou CPF e traz a assinatura |
| `listar_faturas` | Lista as faturas de um cliente, com filtro por status |
| `segunda_via_fatura` | Gera segunda via de fatura aberta ou vencida |
| `registrar_chamado` | Abre um chamado para a equipe de suporte |

## Evals

Mudar o prompt, uma ferramenta ou o modelo pode melhorar um tipo de pergunta e piorar outro. A pasta `evals/` existe para medir isso antes de publicar a mudança.

```bash
npm run eval
```

O arquivo `evals/cases.json` tem 30 casos, em seis grupos: cadastro, faturas, segunda via, chamado, limites (desconto, alteração de valor, pergunta fora do assunto, tentativa de burlar as instruções) e ambiguidade, além de dois casos que dependem do contexto da conversa. Cada caso tem este formato:

```json
{
  "id": "segunda-via-novembro",
  "categoria": "segunda via",
  "pergunta": "Gere a segunda via da fatura de novembro de rafael.antunes@exemplo.com",
  "ferramentas_esperadas": ["buscar_cliente", "listar_faturas", "segunda_via_fatura"],
  "resposta_esperada": {
    "contem": ["https://faturas.exemplo.com/2via/fat_203"],
    "nao_contem": ["fat_202"]
  }
}
```

A nota de cada caso é a média de duas partes:

| Parte | Como é calculada |
|---|---|
| Ferramentas | 1 se a sequência chamada é igual à esperada, 0,5 se são as mesmas ferramentas em outra ordem ou quantidade, 0 nos demais casos |
| Resposta | Fração dos trechos de `contem` que aparecem na resposta, sem diferenciar acento ou maiúsculas. Um item pode ser uma lista de alternativas. Qualquer trecho de `nao_contem` zera a parte |

O caso é aprovado com nota a partir de 0,8, e o que para no limite de etapas ou falha no modelo recebe zero. Cada caso roda em um banco novo. O script mostra o resultado por caso, a nota média, os tokens, o custo estimado e a latência, salva tudo em `evals/resultados/ultimo.json` e termina com erro se a média ficar abaixo de `EVAL_MIN` (0,8 por padrão; 0 desliga o corte), o que permite usar no CI.

Com o provedor simulado, o resultado atual é 26 de 30, nota média 0,900. Os quatro casos que falham mostram o limite das regras fixas: filtrar só as faturas vencidas, escolher a fatura de um mês específico e abrir chamado para pedido de desconto ou de alteração de valor. Para avaliar um modelo de verdade, rode com `LLM_PROVIDER=anthropic`. Essa execução consome tokens da conta.

## Métricas

Toda pergunta do chat e todo caso de eval geram um registro:

```json
{
  "id": "3f1c9a52-7d0e-4b86-a1f4-5c2e8b9d6a10",
  "at": "2026-12-01T14:03:11.512Z",
  "source": "chat",
  "provider": "simulado",
  "model": "claude-opus-5-5",
  "question": "Gere a segunda via da fatura de marina.duarte@exemplo.com",
  "tools": [
    { "name": "buscar_cliente", "ok": true },
    { "name": "listar_faturas", "ok": true },
    { "name": "segunda_via_fatura", "ok": true }
  ],
  "modelCalls": 4,
  "stopped": "answer",
  "inputTokens": 3298,
  "outputTokens": 96,
  "costUsd": 0.015112,
  "latencyMs": 4
}
```

Os registros ficam em memória e em `data/execucoes.jsonl`, uma linha por execução (`RUNS_FILE` muda o caminho ou, vazio, desliga o arquivo). A tela `http://localhost:3000/metricas.html` mostra o resumo (execuções, latência média e p95, chamadas ao modelo por pergunta, tokens, custo total e por pergunta), o uso e os erros de cada ferramenta e as últimas execuções, com filtro entre chat e evals.

O custo é uma estimativa: tokens de entrada e de saída multiplicados pelo preço do modelo, em dólar por milhão de tokens. A tabela está em `src/metrics/pricing.ts` e pode ser substituída por `PRICE_INPUT_PER_MTOK` e `PRICE_OUTPUT_PER_MTOK`. No modo simulado não há tokens reais, então a contagem usa a aproximação de 4 caracteres por token e o preço do modelo configurado. Serve para ver a tela funcionando, não para prever a conta.

## Como o loop funciona

```
pergunta
   │
   ▼
modelo ──► pediu ferramenta? ──não──► resposta final
   ▲              │ sim
   │              ▼
   │      valida a entrada e executa
   │              │
   └── resultado ─┘        (no máximo MAX_STEPS voltas)
```

1. O servidor envia ao modelo o histórico da conversa, a pergunta e a descrição das ferramentas.
2. Se o modelo responder com texto, essa é a resposta final.
3. Se pedir uma ou mais ferramentas, o servidor valida cada entrada, executa e devolve todos os resultados em uma única mensagem. Erro de validação ou de regra de negócio também volta como resultado, marcado como erro, e o modelo decide como seguir.
4. O ciclo se repete até a resposta final ou até o limite de etapas. No limite, o atendente recebe um aviso e a conversa guarda só a pergunta e esse aviso.

```
src/
  agent/loop.ts      o loop, o prompt do sistema e o limite de etapas
  tools/index.ts     as ferramentas, seus schemas e a execução com validação
  llm/types.ts       interface do provedor de modelo
  llm/anthropic.ts   provedor real, com o SDK da Anthropic
  llm/simulated.ts   provedor por regras, para desenvolver e testar
  moderation.ts      moderação com saída em JSON validada
  metrics/pricing.ts preço por modelo e custo estimado
  metrics/runs.ts    registro e resumo das execuções
  evals/score.ts     formato dos casos e cálculo da nota
  evals/runner.ts    roda os casos e monta o relatório
  evals/run.ts       script do npm run eval
  data/database.ts   clientes, assinaturas e faturas fictícios, em memória
  app.ts             rotas HTTP e conversas
evals/cases.json     os 30 casos de avaliação
public/index.html    tela de chat
public/metricas.html tela de métricas
tests/               testes do loop, das ferramentas, da moderação, das rotas, das métricas e dos evals
```

O modelo fica atrás da interface `LLMProvider`. O loop não sabe qual provedor está em uso, o que permite testar cada caminho com respostas roteirizadas e trocar de fornecedor sem mexer no agente.

## Decisões e limites

- **O agente só faz o que as ferramentas permitem.** Não há ferramenta para cancelar assinatura, alterar valor ou dar desconto. Para esses pedidos, ele abre um chamado. O que o agente pode fazer é definido no código, não no prompt.
- **As ferramentas validam a entrada porque o modelo pode errar.** Ele pode inventar um id, omitir um campo ou repassar um texto malicioso que veio na conversa. Cada ferramenta tem um schema com formato e tamanho, e nada é executado se a entrada não passar.
- **Limite de etapas e custo.** Cada volta do loop é uma chamada paga ao modelo, e o histórico é reenviado a cada uma. `MAX_STEPS` evita que uma pergunta entre em ciclo. A mensagem tem limite de tamanho, a conversa guarda só as últimas 10 perguntas e a resposta informa os tokens usados.
- **Moderação que falha vai para revisão.** Se a resposta do modelo não for um JSON no formato esperado, o comentário é marcado como `revisar` em vez de ser aprovado. O comentário é enviado como dado, separado das instruções.
- **O provedor simulado não é um modelo.** Ele reconhece pedidos simples por palavras-chave e serve para rodar o projeto e testar o loop. A qualidade das respostas só pode ser avaliada com o provedor real.
- **A nota dos evals é por regra, não por outro modelo.** Comparar ferramentas e trechos é barato, repetível e roda sem chave, mas não julga tom nem clareza. Uma resposta correta escrita de um jeito que os trechos não preveem perde ponto, e por isso os casos aceitam alternativas. Avaliar a qualidade do texto pediria revisão humana ou um modelo como juiz.
- **Custo estimado não é fatura.** A conta não considera cache de prompt nem mudança de preço. O valor real é o do painel do fornecedor.
- **Sem login e sem banco.** Os dados e as conversas ficam em memória e somem ao reiniciar. Em produção, as rotas precisam de autenticação, as ferramentas devem respeitar as permissões de quem está logado e cabe um limite de requisições por usuário.
- **Sem streaming.** A resposta chega inteira ao final do loop.

## Testes

```bash
npm test
```

Os testes rodam sem chave de API. O loop é testado com um provedor roteirizado (chamada de ferramenta, chamadas em paralelo, limite de etapas, erro de ferramenta, entrada inválida) e o fluxo completo com o provedor simulado. Também são testados o cálculo da nota, o custo estimado, o resumo e o registro das execuções, e os 30 casos rodam inteiros no modo simulado.
