# docpipe

*[Read in English](README.md)*

Pipeline de extração de documentos com LLM. Recebe um documento (PDF/imagem),
**classifica** o tipo, **extrai** dados estruturados com LLM, **valida** a saída e
expõe tudo via **API documentada** — com fila, revisão humana e testes.
Produção em miniatura, não um script.

[![CI](https://github.com/vinicmorandi/docpipe/actions/workflows/ci.yml/badge.svg)](https://github.com/vinicmorandi/docpipe/actions/workflows/ci.yml)

> **Status:** 🚧 pipeline completo, demo em `/`, golden set com
> [resultados versionados](eval/results/history.md) e E2E no CI. Falta só o
> deploy para fechar a etapa 4 — ver [Roteiro](#roteiro).

![docpipe demo](docs/demo.gif)

## Arquitetura

```mermaid
flowchart LR
  U[Upload API] --> S[(MinIO / S3)]
  U --> Q[[Fila: RabbitMQ]]
  Q --> W[Worker]
  W --> C[1. Classifica<br/>LLM: saída enum]
  W --> E[2. Extrai<br/>LLM: JSON estruturado]
  W --> V[3. Valida<br/>Zod — reprova → retry c/ feedback]
  W --> P[(Postgres via Prisma)]
  W -.falha de infra.-> RT[[.retry: TTL + dead-letter]]
  RT -.volta.-> Q
  RT -.esgotou as tentativas.-> DLQ[[.dlq]]
  API[GET /documents/:id] --> P
  R[POST /documents/:id/review] --> P
```

- **API** (`apps/api`): HTTP + Swagger. Recebe upload, enfileira, consulta status/resultado.
- **Worker** (`apps/worker`): consome a fila e roda o pipeline (classifica → extrai → valida → persiste).
- **libs/**: código compartilhado atrás de portas isoladas — `prisma`, `queue` (trocável RabbitMQ→SQS), `storage` (MinIO→S3).

## Stack

NestJS · Prisma + PostgreSQL · RabbitMQ · MinIO (S3-compatible) · OpenAI (structured outputs) · Zod · Docker Compose · pnpm.

## Requisitos

- Node **22+** (há um `.nvmrc`; `nvm use`)
- pnpm (`corepack enable pnpm`)
- Docker + Docker Compose

## Quickstart

```bash
# 1. Infra local (Postgres, RabbitMQ, storage S3 via RustFS)
docker compose up -d

# 2. Dependências
pnpm install

# 3. Variáveis de ambiente
cp .env.example .env   # defina OPENAI_API_KEY — sem ela o worker boota, mas
                       # todo documento falha com erro explicativo

# 4. Aplica as migrations (o Prisma Client já é gerado no install)
pnpm prisma:migrate

# 5. Builda o front-end da demo (React/Vite → apps/web/dist, servido pela API)
pnpm build:web

# 6. Sobe a API (demo em http://localhost:3000, Swagger em /api)
pnpm start:dev

# 7. (outro terminal) sobe o worker
pnpm start:worker:dev

# Desenvolvimento do front com HMR: pnpm dev:web (http://localhost:5173, proxy pra API)
```

Endpoints de infra:

| Serviço | URL |
|---|---|
| **Mesa de revisão (upload, documento, campos)** | http://localhost:3000 |
| API / Swagger | http://localhost:3000/api |
| Health | http://localhost:3000/health |
| RabbitMQ (painel) | http://localhost:15672 — docpipe / docpipe |
| RustFS (S3 console) | http://localhost:9001/rustfs/console/ — docpipe / docpipe123 |

## API

Sem autenticação — é uma demo; em produção entraria auth de verdade na borda.
O upload tem limites configuráveis por ambiente (desligados por padrão): ver
[Guardrails da demo](#guardrails-da-demo).

| Rota | O que faz |
|---|---|
| `POST /documents` | Upload (multipart, campo `file`: PDF/JPEG/PNG/WebP até 10 MB) → armazena no MinIO, registra no Postgres e enfileira. Idempotente por sha256: reenviar o mesmo arquivo devolve o registro existente com `deduplicated: true`. |
| `GET /documents` | Histórico (mais recentes primeiro; `?limit=1–100`, default 20), com extração incluída. |
| `GET /documents/:id` | Status (`QUEUED → PROCESSING → DONE/FAILED`), tipo classificado, dados extraídos (`extraction.data`), `confidences` por atributo, flag `needsReview`, tokens usados e motivo de falha (`error`). |
| `GET /documents/:id/file` | O arquivo original, inline, para a mesa de revisão mostrar ao lado dos campos extraídos. |
| `POST /documents/:id/review` | Correção humana: valida o body contra o **mesmo schema Zod** da extração, guarda o par original/corrigido (auditável) e limpa o `needsReview`. |
| `GET /metrics` | Documentos por status/tipo, pendências de revisão, tokens totais, custo estimado (USD) e profundidade da DLQ. |
| `GET /health` | Liveness + limites da demo em vigor (o front avisa antes de o upload falhar). |

```bash
curl -F "file=@nota.pdf" http://localhost:3000/documents
# → {"id":"…","status":"QUEUED","deduplicated":false,…}
```

### Guardrails da demo

| Env | Default | O que faz |
|---|---|---|
| `DEMO_UPLOADS_ENABLED` | `true` | Kill switch: `false` → `POST /documents` responde 503 |
| `DEMO_RATE_LIMIT_PER_IP_PER_HOUR` | `0` | Uploads por IP por hora (`0` = ilimitado) → 429 |
| `DEMO_MAX_UPLOADS_PER_DAY` | `0` | Teto global de documentos por dia (`0` = ilimitado) → 429 |
| `TRUST_PROXY` | `0` | Nº de proxies a confiar; sem isso `req.ip` é o do load balancer |

Os defaults liberam tudo de propósito: local, `pnpm eval` e CI não podem
esbarrar em teto. No deploy da demo é que se liga — algo como `10` por IP/hora
e `200` por dia. `GET /health` devolve os limites em vigor.

## Layout do monorepo

```
docpipe/
├─ apps/
│  ├─ api/        # HTTP + Swagger (serve o build do web na raiz)
│  ├─ web/        # front-end da demo (React + Vite + TS)
│  └─ worker/     # consumidor da fila (pipeline)
├─ libs/
│  ├─ contracts/  # schemas zod: mensagens da fila + classificação + extração por tipo
│  ├─ llm/        # adapter LLM atrás de porta (OpenAI structured outputs)
│  ├─ prisma/     # PrismaModule/Service
│  ├─ queue/      # adapter de fila atrás de porta (RabbitMQ → SQS)
│  └─ storage/    # adapter de storage atrás de porta (MinIO → S3)
├─ prisma/        # schema + migrations
├─ eval/          # golden set + resultados versionados de cada rodada
├─ docker-compose.yml
└─ .github/workflows/ci.yml
```

## Scripts

| Comando | O que faz |
|---|---|
| `pnpm start:dev` | API em watch mode |
| `pnpm start:worker:dev` | Worker em watch mode |
| `pnpm dev:web` | Front-end com HMR (Vite, proxy pra API) |
| `pnpm build` | Compila api + worker |
| `pnpm build:web` | Typecheck + build do front-end |
| `pnpm lint` | ESLint (--fix) |
| `pnpm test` | Testes unitários (Jest) |
| `pnpm test:e2e` | E2E: API + worker contra a infra do Compose, com LLM stub (não gasta chave) |
| `pnpm eval` | Roda o golden set contra o pipeline real, mede acurácia e grava o resultado (requer API+worker+OPENAI_API_KEY) |
| `pnpm prisma:migrate` | Cria/aplica migration |
| `pnpm prisma:studio` | UI do banco |

## Design decisions

1. **Saída estruturada + validação + retry** ✅ — o LLM responde sob JSON Schema
   strict (structured outputs); a resposta ainda passa pelo Zod do tipo
   (validação semântica: datas ISO, moeda ISO 4217). Reprovou → reenvia **uma**
   vez com os erros de validação no prompt; reprovou de novo → `FAILED`.
   Nada de parsear texto solto.
2. **Idempotência** ✅ — sha256 do arquivo como chave única (com tratamento da
   corrida P2002); redelivery da fila também é idempotente (doc `DONE` não
   reprocessa).
3. **Custo/observabilidade** ✅ — tokens de prompt/completion somados
   (classificação + extração) persistidos por documento; `GET /metrics` agrega
   contagens, tokens e custo estimado (preços por 1M configuráveis).
4. **Confiança** ✅ — o LLM devolve `confidence` (0–1) por atributo; qualquer uma
   abaixo de `CONFIDENCE_THRESHOLD` (default 0.7) → `needsReview: true`, limpo
   pela revisão humana.
5. **Golden set + histórico** ✅ — 13 documentos sintéticos (sem dados reais) em
   [eval/golden-set.json](eval/golden-set.json); `pnpm eval` gera os PDFs, roda o
   pipeline real, mede a acurácia campo a campo e **grava o resultado** em
   [eval/results/](eval/results/history.md). Ver [Avaliação](#avaliação).
6. **Schema pro LLM ≠ schema de validação** — o structured output vai sem
   regex/formats (suporte irregular no modo strict); a validação semântica
   (datas ISO, moeda ISO 4217) roda no nosso Zod — e é a reprovação dela que
   alimenta o retry com feedback.
7. **DLQ com backoff** ✅ — falha de infra (storage/banco fora do ar) reenfileira
   até `QUEUE_MAX_ATTEMPTS` com `QUEUE_RETRY_DELAY_MS` de atraso e só então cai
   na `<fila>.dlq`, com o primeiro e o último erro nos headers; mensagem
   malformada vai direto pra DLQ, porque reprocessar o mesmo payload nunca muda
   de resultado. O atraso vem de uma fila auxiliar com TTL que dead-letter de
   volta pra principal — assim a fila principal **nunca muda de argumentos** e
   não colide com filas já declaradas. A profundidade da DLQ aparece no
   `/metrics` e na demo: fila terminal invisível é fila terminal esquecida.
8. **Guardrails da demo pública** ✅ — a API é aberta e cada upload gasta tokens
   de uma chave real. `POST /documents` (só ela) passa por limite por IP/hora,
   teto diário global e kill switch. Tudo **desligado por padrão** (`0` =
   ilimitado) para não atrapalhar dev/eval/CI: quem liga é o ambiente do
   deploy. A janela por IP é in-memory de propósito — uma instância só; com
   réplicas isso vira Redis, mas aí já não é mais uma demo.
9. **Timeout explícito no LLM** ✅ — o default do SDK da OpenAI é 10 min e 2
   retries; como o worker usa `prefetch(1)`, uma requisição pendurada trava a
   fila inteira por até meia hora. Foi exatamente o que aconteceu numa rodada
   do eval. Agora `OPENAI_TIMEOUT_MS` (90s) transforma o travamento em falha
   com motivo.

## What I'd do differently at scale

Batching de requisições ao LLM · cache de resultados por hash · multi-tenant +
auth real · storage/fila gerenciados (S3 + SQS) · rate limit distribuído
(Redis) no lugar da janela in-memory. _(discussão, não implementado na v1)_

## Avaliação

`pnpm eval` é o teste de qualidade do pipeline: gera os PDFs do golden set,
manda pela API de verdade, espera o worker e compara campo a campo com o
esperado. Cada rodada completa vira um arquivo em `eval/results/` e uma linha
em [eval/results/history.md](eval/results/history.md):

| Data | Modelo | Prompt | Casos | Campos | Acurácia | Tokens | Custo |
|---|---|---|---|---|---|---|---|
| 2026-08-16 | `gpt-5-mini-2025-08-07` | `8384dc4d` | 13/13 | 104/104 | 100% | 28.176 | US$ 0,0311 |

Duas decisões que fazem o número significar alguma coisa:

- **Cada rodada reprocessa de verdade.** A idempotência por sha256 faria a
  segunda rodada só reler o banco — um eval que não reexecuta o pipeline não
  mede prompt nenhum. Por isso o gerador injeta um comentário PDF com o id da
  rodada: muda o hash do arquivo sem mudar uma vírgula do que o modelo lê.
  (`--reuse` pula isso quando você só quer reler o resultado anterior.)
- **A coluna `Prompt` é o sha256 de
  [prompts.ts](apps/worker/src/processing/prompts.ts)**, onde vivem todos os
  prompts do pipeline. Rodadas com fingerprints diferentes mediram prompts
  diferentes — é o que separa "melhorei o prompt" de "o modelo estava de bom
  humor". Rodada parcial (`--only`) não entra no histórico.

## Testes

| Camada | O quê |
|---|---|
| Unit | 44 testes: validadores, classificador/extrator com LLM mockado, retry, decisão de DLQ, limites da demo |
| E2E | `pnpm test:e2e` sobe API + worker contra **Postgres, RabbitMQ e storage S3 (RustFS) reais** (o mesmo `docker compose` do README) e só troca o LLM por um stub determinístico — upload → fila → worker → `DONE`, review, dedup, tipo fora do MVP e `/metrics` |
| Eval | O golden set acima, contra o modelo de verdade |

O E2E roda no CI a cada push, sem gastar chave da OpenAI. É a razão prática de
o LLM estar atrás de uma porta: dá pra trocar só ele e exercitar o resto de
ponta a ponta.

> Detalhe do harness: `pnpm test:e2e` chama o Jest com
> `--experimental-vm-modules` porque o `FileTypeValidator` do Nest confere o
> magic number importando o `file-type` (ESM) dinamicamente — sem a flag, o
> import falha dentro da VM do Jest e **todo upload vira 422** num pipeline que
> funciona perfeitamente fora dele.

## Roteiro

| Etapa | Entrega | Status |
|---|---|---|
| 0 | Setup: monorepo + Compose + API/worker bootados + Swagger | ✅ |
| 1 | Upload → S3 → fila (idempotência, worker consumindo, testes unit) | ✅ |
| 2 | Worker: classificação + extração + Zod + retry c/ feedback + persistência (recibo ponta a ponta) | ✅ |
| 3 | Outros 2 tipos, confidence/needs_review, review, `/metrics`, golden set + eval | ✅ |
| 4 | Página de demo ✅ · README com GIF ✅ · badge CI ✅ · eval versionado ✅ · E2E no CI ✅ · DLQ ✅ · guardrails da demo ✅ · deploy ⬜ | 🔶 |

## Licença

MIT
