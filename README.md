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
  "usage": { "inputTokens": 0, "outputTokens": 0 }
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
| `GET` | `/health` | Situação do serviço e provedor em uso |

## Ferramentas do agente

| Ferramenta | O que faz |
|---|---|
| `buscar_cliente` | Busca por nome, e-mail ou CPF e traz a assinatura |
| `listar_faturas` | Lista as faturas de um cliente, com filtro por status |
| `segunda_via_fatura` | Gera segunda via de fatura aberta ou vencida |
| `registrar_chamado` | Abre um chamado para a equipe de suporte |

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
  data/database.ts   clientes, assinaturas e faturas fictícios, em memória
  app.ts             rotas HTTP e conversas
public/index.html    tela de chat
tests/               testes do loop, das ferramentas, da moderação e das rotas
```

O modelo fica atrás da interface `LLMProvider`. O loop não sabe qual provedor está em uso, o que permite testar cada caminho com respostas roteirizadas e trocar de fornecedor sem mexer no agente.

## Decisões e limites

- **O agente só faz o que as ferramentas permitem.** Não há ferramenta para cancelar assinatura, alterar valor ou dar desconto. Para esses pedidos, ele abre um chamado. O que o agente pode fazer é definido no código, não no prompt.
- **As ferramentas validam a entrada porque o modelo pode errar.** Ele pode inventar um id, omitir um campo ou repassar um texto malicioso que veio na conversa. Cada ferramenta tem um schema com formato e tamanho, e nada é executado se a entrada não passar.
- **Limite de etapas e custo.** Cada volta do loop é uma chamada paga ao modelo, e o histórico é reenviado a cada uma. `MAX_STEPS` evita que uma pergunta entre em ciclo. A mensagem tem limite de tamanho, a conversa guarda só as últimas 10 perguntas e a resposta informa os tokens usados.
- **Moderação que falha vai para revisão.** Se a resposta do modelo não for um JSON no formato esperado, o comentário é marcado como `revisar` em vez de ser aprovado. O comentário é enviado como dado, separado das instruções.
- **O provedor simulado não é um modelo.** Ele reconhece pedidos simples por palavras-chave e serve para rodar o projeto e testar o loop. A qualidade das respostas só pode ser avaliada com o provedor real.
- **Sem login e sem banco.** Os dados e as conversas ficam em memória e somem ao reiniciar. Em produção, as rotas precisam de autenticação, as ferramentas devem respeitar as permissões de quem está logado e cabe um limite de requisições por usuário.
- **Sem streaming.** A resposta chega inteira ao final do loop.

## Testes

```bash
npm test
```

Os testes rodam sem chave de API. O loop é testado com um provedor roteirizado (chamada de ferramenta, chamadas em paralelo, limite de etapas, erro de ferramenta, entrada inválida) e o fluxo completo com o provedor simulado.
