# docpipe

Pipeline de extração de documentos com LLM. Recebe um documento (PDF/imagem),
**classifica** o tipo, **extrai** dados estruturados com LLM, **valida** a saída e
expõe tudo via **API documentada** — com fila, revisão humana e testes.
Produção em miniatura, não um script.

> **Status:** 🚧 etapa 2 concluída — pipeline LLM funcionando ponta a ponta para
> recibo/nota fiscal: classificação (enum) → extração (structured output) →
> validação Zod com **retry com feedback** → persistência com tokens por documento.
> Currículo/fatura, confidence e review entram na etapa 3 — ver [Roteiro](#roteiro).

<!-- TODO(etapa 4): badge de CI verde
[![CI](https://github.com/<user>/docpipe/actions/workflows/ci.yml/badge.svg)](https://github.com/<user>/docpipe/actions/workflows/ci.yml)
-->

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
# 1. Infra local (Postgres, RabbitMQ, MinIO)
docker compose up -d

# 2. Dependências
pnpm install

# 3. Variáveis de ambiente
cp .env.example .env   # defina OPENAI_API_KEY — sem ela o worker boota, mas
                       # todo documento falha com erro explicativo

# 4. Gera o Prisma Client
pnpm prisma:generate

# 5. Sobe a API (Swagger em http://localhost:3000/api)
pnpm start:dev

# 6. (outro terminal) sobe o worker
pnpm start:worker:dev
```

Endpoints de infra:

| Serviço | URL |
|---|---|
| API / Swagger | http://localhost:3000/api |
| Health | http://localhost:3000/health |
| RabbitMQ (painel) | http://localhost:15672 — docpipe / docpipe |
| MinIO (console) | http://localhost:9001 — docpipe / docpipe123 |

## API

Autenticação: header `x-api-key` (valor de `API_KEY` no `.env`).

| Rota | O que faz |
|---|---|
| `POST /documents` | Upload (multipart, campo `file`: PDF/JPEG/PNG/WebP até 10 MB) → armazena no MinIO, registra no Postgres e enfileira. Idempotente por sha256: reenviar o mesmo arquivo devolve o registro existente com `deduplicated: true`. |
| `GET /documents/:id` | Status (`QUEUED → PROCESSING → DONE/FAILED`), tipo classificado, dados extraídos (`extraction.data`), tokens usados e motivo de falha (`error`). |

```bash
curl -H "x-api-key: $API_KEY" -F "file=@nota.pdf" http://localhost:3000/documents
# → {"id":"…","status":"QUEUED","deduplicated":false,…}
```

## Layout do monorepo

```
docpipe/
├─ apps/
│  ├─ api/        # HTTP + Swagger
│  └─ worker/     # consumidor da fila (pipeline)
├─ libs/
│  ├─ contracts/  # schemas zod: mensagens da fila + classificação + extração por tipo
│  ├─ llm/        # adapter LLM atrás de porta (OpenAI structured outputs)
│  ├─ prisma/     # PrismaModule/Service
│  ├─ queue/      # adapter de fila atrás de porta (RabbitMQ → SQS)
│  └─ storage/    # adapter de storage atrás de porta (MinIO → S3)
├─ prisma/        # schema + migrations
├─ docker-compose.yml
└─ .github/workflows/ci.yml
```

## Scripts

| Comando | O que faz |
|---|---|
| `pnpm start:dev` | API em watch mode |
| `pnpm start:worker:dev` | Worker em watch mode |
| `pnpm build` | Compila api + worker |
| `pnpm lint` | ESLint (--fix) |
| `pnpm test` | Testes unitários (Jest) |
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
3. **Custo/observabilidade** 🔶 — tokens de prompt/completion somados
   (classificação + extração) persistidos por documento e logados; endpoint
   `/metrics` agregado entra na etapa 3.
4. **Confiança** ⬜ — etapa 3: `confidence` por atributo; abaixo do limiar → `needs_review`.
5. **Golden set** ⬜ — etapa 3: 10–15 docs de exemplo + `pnpm eval` comparando com o esperado.

## What I'd do differently at scale

Batching de requisições ao LLM · cache de resultados por hash · DLQ para falhas · multi-tenant + auth real · storage/fila gerenciados (S3 + SQS). _(discussão, não implementado na v1)_

## Roteiro

| Etapa | Entrega | Status |
|---|---|---|
| 0 | Setup: monorepo + Compose + API/worker bootados + Swagger | ✅ |
| 1 | Upload → S3 → fila (idempotência, API key, worker consumindo, testes unit) | ✅ |
| 2 | Worker: classificação + extração + Zod + retry c/ feedback + persistência (recibo ponta a ponta) | ✅ |
| 3 | Outros 2 tipos, retry c/ feedback, confidence/needs_review, review, golden set + eval | ⬜ |
| 4 | Página de demo, README com GIF, CI verde, deploy (Railway/Fly.io) | ⬜ |

## Licença

MIT
