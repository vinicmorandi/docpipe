#!/usr/bin/env node
/**
 * Avaliação do pipeline contra o golden set (eval/golden-set.json).
 *
 * Para cada caso: gera um PDF sintético, envia pro POST /documents, espera o
 * worker terminar (polling) e compara o resultado com o esperado. No fim grava
 * eval/results/<data>-<modelo>.json e reconstrói eval/results/history.md — é
 * essa série que permite comparar acurácia entre versões de prompt.
 *
 * Pré-requisitos: docker compose up -d, API e worker rodando, OPENAI_API_KEY no .env.
 * Uso: pnpm eval [--only <nome-parcial>] [--reuse]
 *   --reuse  não força reprocessamento: reaproveita o que já está no banco
 *            (rápido e sem custo, mas não testa o pipeline de novo).
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const resultsDir = resolve(root, 'eval', 'results');

// --- config (.env minimalista, sem dependência de dotenv) ---
const env = {};
try {
  for (const line of readFileSync(resolve(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
} catch {
  /* sem .env — usa defaults/ambiente */
}
const API_URL = process.env.API_URL ?? `http://localhost:${env.PORT ?? 3000}`;
const POLL_INTERVAL_MS = 2000;
const TIMEOUT_MS = 180_000;
const PROMPT_COST_PER_1M = parseFloat(env.LLM_PROMPT_COST_PER_1M ?? '0.15');
const COMPLETION_COST_PER_1M = parseFloat(
  env.LLM_COMPLETION_COST_PER_1M ?? '0.60',
);

/**
 * Fingerprint dos prompts em vigor. Rodadas com fingerprints diferentes não são
 * comparáveis campo a campo — é exatamente o que se quer enxergar no histórico.
 */
function promptFingerprint() {
  const file = resolve(root, 'apps/worker/src/processing/prompts.ts');
  return createHash('sha256')
    .update(readFileSync(file))
    .digest('hex')
    .slice(0, 12);
}

// --- gerador de PDF de 1 página com texto (Helvetica, encoding padrão) ---
function makePdf(lines, nonce) {
  const esc = (s) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const text = lines.map((l) => `(${esc(l)}) Tj T*`).join('\n');
  const stream = `BT /F1 11 Tf 14 TL 50 780 Td\n${text}\nET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
  ];
  // Comentário PDF com o id da rodada: muda o sha256 do arquivo (e portanto
  // fura a idempotência, forçando reprocessamento real) sem mudar uma vírgula
  // do que o modelo lê — comentário não é conteúdo renderizado.
  let pdf = '%PDF-1.4\n';
  if (nonce) pdf += `%docpipe-run ${nonce}\n`;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

// --- comparadores (lenientes de propósito: eval mede extração, não formatação) ---
const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
function matches(expected, actual) {
  if (expected === null) return actual === null;
  if (typeof expected === 'number') {
    return typeof actual === 'number' && Math.abs(expected - actual) < 0.01;
  }
  if (typeof expected === 'string') {
    if (typeof actual !== 'string') return false;
    const e = norm(expected);
    const a = norm(actual);
    return a === e || a.includes(e) || e.includes(a);
  }
  return JSON.stringify(expected) === JSON.stringify(actual);
}

const ARRAY_COUNTS = {
  itemsCount: 'items',
  skillsCount: 'skills',
  experienceCount: 'experience',
  educationCount: 'education',
};

function gradeCase(c, doc) {
  const checks = [];
  const type = doc.type?.toLowerCase() ?? null;
  checks.push({ field: 'type', ok: type === c.expectedType, got: type });

  if (c.expectedType === 'other') {
    // Tipo fora do MVP: o certo é FAILED com erro explicativo, nunca extração.
    checks.push({ field: 'status', ok: doc.status === 'FAILED', got: doc.status });
    return checks;
  }

  checks.push({ field: 'status', ok: doc.status === 'DONE', got: doc.status });
  const data = doc.extraction?.data ?? {};
  for (const [key, expected] of Object.entries(c.expected)) {
    if (key in ARRAY_COUNTS) {
      const arr = data[ARRAY_COUNTS[key]];
      checks.push({
        field: key,
        ok: Array.isArray(arr) && arr.length === expected,
        got: Array.isArray(arr) ? arr.length : typeof arr,
      });
    } else {
      checks.push({ field: key, ok: matches(expected, data[key]), got: data[key] });
    }
  }
  return checks;
}

// --- pipeline por caso ---
async function api(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, options);
  if (!res.ok && res.status !== 201) {
    throw new Error(`${options.method ?? 'GET'} ${path} → HTTP ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

async function runCase(c, nonce) {
  const form = new FormData();
  form.append(
    'file',
    new Blob([makePdf(c.lines, nonce)], { type: 'application/pdf' }),
    `${c.name}.pdf`,
  );
  const uploaded = await api('/documents', { method: 'POST', body: form });

  const deadline = Date.now() + TIMEOUT_MS;
  let doc = uploaded;
  while (!['DONE', 'FAILED'].includes(doc.status)) {
    if (Date.now() > deadline) throw new Error('timeout esperando o worker');
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    doc = await api(`/documents/${uploaded.id}`);
  }
  // GET final sempre: a resposta do POST (ex.: dedup de doc já DONE) não
  // inclui a extraction — só o GET traz o documento completo.
  doc = await api(`/documents/${uploaded.id}`);
  return { doc, reused: uploaded.deduplicated === true };
}

// --- persistência dos resultados ---
const slug = (s) => s.replace(/[^a-zA-Z0-9._-]/g, '-');

function writeRun(run) {
  mkdirSync(resultsDir, { recursive: true });
  const stamp = run.startedAt.slice(0, 16).replace(/[:T]/g, '-');
  const file = resolve(resultsDir, `${stamp}-${slug(run.model)}.json`);
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
}

/** Reconstrói a tabela histórica a partir de todos os runs gravados. */
function writeHistory() {
  const runs = readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(resolve(resultsDir, f), 'utf8')))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const rows = runs.map((r) => {
    const date = r.startedAt.slice(0, 10);
    const cases = `${r.totals.casesPassed}/${r.totals.cases}`;
    const fields = `${r.totals.fieldsOk}/${r.totals.fields}`;
    const tokens = r.usage.promptTokens + r.usage.completionTokens;
    return `| ${date} | \`${r.model}\` | \`${r.promptFingerprint}\` | ${cases} | ${fields} | ${r.totals.accuracy}% | ${tokens.toLocaleString('en-US')} | US$ ${r.usage.estimatedCostUsd.toFixed(4)} |`;
  });

  const md = `# Histórico do eval

Gerado por \`pnpm eval\` — uma linha por rodada. \`prompt\` é o sha256 curto de
\`apps/worker/src/processing/prompts.ts\`: rodadas com fingerprints diferentes
mediram prompts diferentes.

| Data | Modelo | Prompt | Casos | Campos | Acurácia | Tokens | Custo |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
  writeFileSync(resolve(resultsDir, 'history.md'), md);
}

// --- main ---
const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null;
// Sem --reuse cada rodada gera arquivos inéditos: a idempotência por sha256
// faria a 2ª rodada só reler o banco, e um eval que não reexecuta o pipeline
// não mede prompt nenhum.
const nonce = process.argv.includes('--reuse') ? null : randomUUID();
const { cases } = JSON.parse(
  readFileSync(resolve(root, 'eval', 'golden-set.json'), 'utf8'),
);
const selected = only ? cases.filter((c) => c.name.includes(only)) : cases;

const startedAt = new Date().toISOString();
console.log(
  `docpipe eval — ${selected.length} caso(s) contra ${API_URL}` +
    `${nonce ? '' : ' (--reuse: sem reprocessar)'}\n`,
);

const results = [];
let totalChecks = 0;
let totalOk = 0;
let failures = 0;
let promptTokens = 0;
let completionTokens = 0;
let model = env.OPENAI_MODEL ?? 'desconhecido';

for (const c of selected) {
  const startedCase = Date.now();
  try {
    const { doc, reused } = await runCase(c, nonce);
    const checks = gradeCase(c, doc);
    const ok = checks.filter((ch) => ch.ok).length;
    totalChecks += checks.length;
    totalOk += ok;
    promptTokens += doc.extraction?.promptTokens ?? 0;
    completionTokens += doc.extraction?.completionTokens ?? 0;
    if (doc.extraction?.model) model = doc.extraction.model;
    if (ok !== checks.length) failures++;

    results.push({
      name: c.name,
      expectedType: c.expectedType,
      status: doc.status,
      passed: ok === checks.length,
      fieldsOk: ok,
      fields: checks.length,
      retries: doc.extraction?.retries ?? null,
      needsReview: doc.needsReview,
      reused,
      durationMs: Date.now() - startedCase,
      failedChecks: checks
        .filter((ch) => !ch.ok)
        .map(({ field, got }) => ({ field, got })),
    });

    console.log(
      `[${ok === checks.length ? 'PASS' : 'PARTIAL'}] ${c.name} — ${ok}/${checks.length}`,
    );
    for (const ch of checks.filter((x) => !x.ok)) {
      console.log(`    ✗ ${ch.field}: obtido=${JSON.stringify(ch.got)}`);
    }
  } catch (error) {
    failures++;
    results.push({
      name: c.name,
      expectedType: c.expectedType,
      status: 'ERROR',
      passed: false,
      fieldsOk: 0,
      fields: 0,
      error: error.message,
      durationMs: Date.now() - startedCase,
    });
    console.log(`[ERROR] ${c.name} — ${error.message}`);
  }
}

const accuracy = totalChecks
  ? Number(((totalOk / totalChecks) * 100).toFixed(1))
  : 0;
const estimatedCostUsd = Number(
  (
    (promptTokens / 1_000_000) * PROMPT_COST_PER_1M +
    (completionTokens / 1_000_000) * COMPLETION_COST_PER_1M
  ).toFixed(6),
);

const run = {
  startedAt,
  finishedAt: new Date().toISOString(),
  model,
  promptFingerprint: promptFingerprint(),
  reprocessed: nonce !== null,
  subset: only,
  totals: {
    cases: selected.length,
    casesPassed: selected.length - failures,
    fields: totalChecks,
    fieldsOk: totalOk,
    accuracy,
  },
  usage: { promptTokens, completionTokens, estimatedCostUsd },
  cases: results,
};

console.log(`\nAcurácia de campos: ${totalOk}/${totalChecks} (${accuracy}%)`);
console.log(
  `Tokens: ${promptTokens + completionTokens} · custo estimado US$ ${estimatedCostUsd.toFixed(4)}`,
);

// Rodada parcial (--only) não entra no histórico: a série compara rodadas
// completas, e meia dúzia de casos escolhidos a dedo distorceria a acurácia.
if (only) {
  console.log('Rodada parcial (--only): resultado não gravado no histórico.');
} else {
  const file = writeRun(run);
  writeHistory();
  console.log(`Resultado gravado em ${file.replace(root, '.')}`);
}

console.log(failures === 0 ? 'Golden set: tudo verde ✔' : `${failures} caso(s) com falha`);
process.exit(failures === 0 ? 0 : 1);
