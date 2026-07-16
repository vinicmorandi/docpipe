#!/usr/bin/env node
/**
 * Avaliação do pipeline contra o golden set (eval/golden-set.json).
 *
 * Para cada caso: gera um PDF sintético, envia pro POST /documents, espera o
 * worker terminar (polling) e compara o resultado com o esperado.
 *
 * Pré-requisitos: docker compose up -d, API e worker rodando, OPENAI_API_KEY no .env.
 * Uso: pnpm eval [--only <nome-parcial>]
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

// --- gerador de PDF de 1 página com texto (Helvetica, encoding padrão) ---
function makePdf(lines) {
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
  let pdf = '%PDF-1.4\n';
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

async function runCase(c) {
  const form = new FormData();
  form.append(
    'file',
    new Blob([makePdf(c.lines)], { type: 'application/pdf' }),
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
  return gradeCase(c, doc);
}

// --- main ---
const only = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null;
const { cases } = JSON.parse(
  readFileSync(resolve(root, 'eval', 'golden-set.json'), 'utf8'),
);
const selected = only ? cases.filter((c) => c.name.includes(only)) : cases;

console.log(`docpipe eval — ${selected.length} caso(s) contra ${API_URL}\n`);

let totalChecks = 0;
let totalOk = 0;
let failures = 0;

for (const c of selected) {
  try {
    const checks = await runCase(c);
    const ok = checks.filter((ch) => ch.ok).length;
    totalChecks += checks.length;
    totalOk += ok;
    const icon = ok === checks.length ? 'PASS' : 'PARTIAL';
    if (ok !== checks.length) failures++;
    console.log(`[${icon}] ${c.name} — ${ok}/${checks.length}`);
    for (const ch of checks.filter((x) => !x.ok)) {
      console.log(`    ✗ ${ch.field}: obtido=${JSON.stringify(ch.got)}`);
    }
  } catch (error) {
    failures++;
    console.log(`[ERROR] ${c.name} — ${error.message}`);
  }
}

const accuracy = totalChecks ? ((totalOk / totalChecks) * 100).toFixed(1) : '0';
console.log(`\nAcurácia de campos: ${totalOk}/${totalChecks} (${accuracy}%)`);
console.log(failures === 0 ? 'Golden set: tudo verde ✔' : `${failures} caso(s) com falha`);
process.exit(failures === 0 ? 0 : 1);
