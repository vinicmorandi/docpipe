import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { LLM_PORT } from '@app/llm';
import { AppModule } from '../src/app.module';
import { WorkerModule } from '../../worker/src/worker.module';
import { StubLlmService } from './stub-llm.service';

/**
 * E2E de verdade: API + worker no mesmo processo, contra Postgres, RabbitMQ e
 * MinIO reais (docker compose). Só o LLM é stub — ver stub-llm.service.ts.
 *
 * Roda por `pnpm test:e2e`, que chama o Jest com --experimental-vm-modules: o
 * FileTypeValidator do Nest confere o magic number importando o `file-type`
 * (ESM) dinamicamente, e sem essa flag o import falha dentro da VM do Jest —
 * todo upload viraria 422 num pipeline que funciona perfeitamente em produção.
 */

interface DocumentBody {
  id: string;
  status: 'QUEUED' | 'PROCESSING' | 'DONE' | 'FAILED';
  type: string | null;
  error: string | null;
  needsReview: boolean;
  deduplicated?: boolean;
  extraction?: {
    data: Record<string, unknown>;
    promptTokens: number;
    completionTokens: number;
  };
}

interface MetricsBody {
  documents: { total: number };
  estimatedCostUsd: number;
  deadLetter: { queue: string; messages: number | null };
}

/** PDF mínimo válido. O conteúdo não importa: quem "lê" o documento é o stub. */
function makePdf(marker: string): Buffer {
  const stream = `BT /F1 12 Tf 50 700 Td (${marker}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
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

describe('pipeline (e2e)', () => {
  let api: INestApplication<Server>;
  let worker: INestApplication<Server>;
  // Marcador único por execução: o sha256 do arquivo é chave de idempotência,
  // então sem isto a segunda rodada leria o documento da rodada anterior.
  const runId = randomUUID();

  beforeAll(async () => {
    const apiRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    api = apiRef.createNestApplication();
    await api.init();

    const workerRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(LLM_PORT)
      .useClass(StubLlmService)
      .compile();
    worker = workerRef.createNestApplication();
    await worker.init();
  });

  afterAll(async () => {
    await worker?.close();
    await api?.close();
  });

  const http = () => request(api.getHttpServer());

  const upload = async (fileName: string): Promise<DocumentBody> => {
    const res = await http()
      .post('/documents')
      .attach('file', makePdf(`${fileName} ${runId}`), {
        filename: fileName,
        contentType: 'application/pdf',
      })
      .expect(201);
    return res.body as DocumentBody;
  };

  const get = async (id: string): Promise<DocumentBody> => {
    const res = await http().get(`/documents/${id}`).expect(200);
    return res.body as DocumentBody;
  };

  /** Espera o worker terminar — o processamento é assíncrono via fila. */
  async function waitForCompletion(id: string): Promise<DocumentBody> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const doc = await get(id);
      if (doc.status === 'DONE' || doc.status === 'FAILED') return doc;
      if (Date.now() > deadline) {
        throw new Error(`timeout: documento ${id} ficou em ${doc.status}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  it('upload → fila → worker → DONE com dados extraídos e tokens contados', async () => {
    const uploaded = await upload(`recibo-${runId}.pdf`);
    expect(uploaded.status).toBe('QUEUED');
    expect(uploaded.deduplicated).toBe(false);

    const doc = await waitForCompletion(uploaded.id);

    expect(doc.status).toBe('DONE');
    expect(doc.type).toBe('RECEIPT');
    expect(doc.extraction?.data.merchantName).toBe('Padaria do Zé');
    expect(doc.extraction?.data.totalAmount).toBe(42.5);
    expect(doc.extraction?.data.items).toHaveLength(2);
    // Classificação + extração somadas.
    expect(doc.extraction?.promptTokens).toBe(200);
    expect(doc.extraction?.completionTokens).toBe(40);
    expect(doc.needsReview).toBe(false);
  });

  it('serve o arquivo original para a mesa de revisão', async () => {
    const uploaded = await upload(`original-${runId}.pdf`);

    const res = await http()
      .get(`/documents/${uploaded.id}/file`)
      .buffer(true)
      .parse((stream, done) => {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^inline;/);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // não deixa o worker no meio deste volume quando a suíte fechar
    await waitForCompletion(uploaded.id);
  });

  it('confidence abaixo do limiar → DONE marcado para revisão, e a review limpa a flag', async () => {
    const uploaded = await upload(`recibo-ilegivel-${runId}.pdf`);
    const doc = await waitForCompletion(uploaded.id);

    expect(doc.status).toBe('DONE');
    expect(doc.needsReview).toBe(true);

    const res = await http()
      .post(`/documents/${uploaded.id}/review`)
      .send({
        data: { ...doc.extraction?.data, merchantTaxId: '11.111.111/0001-11' },
      })
      .expect(201);
    const reviewed = res.body as DocumentBody;

    expect(reviewed.needsReview).toBe(false);
    expect(reviewed.extraction?.data.merchantTaxId).toBe('11.111.111/0001-11');
  });

  it('review com dados fora do schema → 422 sem alterar o documento', async () => {
    const uploaded = await upload(`recibo-review-${runId}.pdf`);
    const doc = await waitForCompletion(uploaded.id);

    await http()
      .post(`/documents/${uploaded.id}/review`)
      .send({ data: { ...doc.extraction?.data, issuedAt: '15/08/2026' } })
      .expect(422);

    const unchanged = await get(uploaded.id);
    expect(unchanged.extraction?.data.issuedAt).toBe('2026-08-15');
  });

  it('tipo fora do MVP → FAILED com motivo, sem extração', async () => {
    const uploaded = await upload(`outro-${runId}.pdf`);
    const doc = await waitForCompletion(uploaded.id);

    expect(doc.status).toBe('FAILED');
    expect(doc.type).toBe('OTHER');
    expect(doc.error).toContain('não suportado');
    expect(doc.extraction).toBeUndefined();
  });

  it('mesmo arquivo duas vezes → dedup pelo sha256, sem reprocessar', async () => {
    const first = await upload(`duplicado-${runId}.pdf`);
    await waitForCompletion(first.id);

    const second = await upload(`duplicado-${runId}.pdf`);

    expect(second.deduplicated).toBe(true);
    expect(second.id).toBe(first.id);
  });

  it('/metrics responde com contagens, custo e profundidade da DLQ', async () => {
    const res = await http().get('/metrics').expect(200);
    const metrics = res.body as MetricsBody;

    expect(metrics.documents.total).toBeGreaterThan(0);
    expect(typeof metrics.estimatedCostUsd).toBe('number');
    expect(metrics.deadLetter.queue).toMatch(/\.dlq$/);
    // Broker acessível no E2E: tem que vir número, não o null de fallback.
    expect(typeof metrics.deadLetter.messages).toBe('number');
  });
});
