import { useState } from 'react';
import type { DocumentResponse, DocumentStatus, DocumentType } from '../types';
import { ReviewForm } from './ReviewForm';

const CONFIDENCE_THRESHOLD = 0.7;

const TYPE_TAG: Record<DocumentType, string> = {
  RECEIPT: 'RECIBO',
  RESUME: 'CURRÍCULO',
  INVOICE: 'FATURA',
  OTHER: 'OUTRO',
};

const MINI_STATUS: Record<DocumentStatus, { label: string; cls: string }> = {
  QUEUED: { label: 'EM TRÂNSITO', cls: 'animate-pulse text-muted' },
  PROCESSING: { label: 'EM TRÂNSITO', cls: 'animate-pulse text-muted' },
  DONE: { label: 'ENTREGUE', cls: 'text-ok' },
  FAILED: { label: 'EXTRAVIADO', cls: 'text-brand' },
};

const STEP_BASE =
  'border-[1.5px] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.15em]';

/** Rastreio do volume: RECEBIDO ▸ PROCESSANDO ▸ ENTREGUE (ou EXTRAVIADO). */
function Track({ status }: { status: DocumentStatus }) {
  const reached: Record<DocumentStatus, number> = {
    QUEUED: 0,
    PROCESSING: 1,
    DONE: 2,
    FAILED: 2,
  };
  const idx = reached[status];
  const failed = status === 'FAILED';

  const stepClass = (i: number): string => {
    if (i < idx) return `${STEP_BASE} border-ink bg-ink text-sheet`;
    if (i > idx) return `${STEP_BASE} border-soft text-edge`;
    if (failed) return `${STEP_BASE} border-brand bg-brand text-white`;
    if (status === 'DONE') return `${STEP_BASE} border-ok bg-ok-soft text-ok`;
    return `${STEP_BASE} animate-pulse border-brand bg-brand-soft text-brand`;
  };

  const labels = ['RECEBIDO', 'PROCESSANDO', failed ? 'EXTRAVIADO' : 'ENTREGUE'];

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-[7px]">
      {labels.map((label, i) => (
        <span key={label} style={{ display: 'contents' }}>
          {i > 0 && <span className="text-[11px] text-edge">▸</span>}
          <span className={stepClass(i)}>{label}</span>
        </span>
      ))}
    </div>
  );
}

const formatTrackingCode = (sha256: string): string =>
  (sha256.slice(0, 16).toUpperCase().match(/.{4}/g) ?? []).join(' ');

interface Props {
  doc: DocumentResponse;
  defaultExpanded: boolean;
  onUpdated: (doc: DocumentResponse) => void;
  onToast: (kind: 'ok' | 'err', text: string) => void;
}

export function DocumentCard({ doc, defaultExpanded, onUpdated, onToast }: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [jsonOpen, setJsonOpen] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const { extraction } = doc;
  const mini = MINI_STATUS[doc.status];

  const retriesLabel =
    extraction &&
    (extraction.retries === 0
      ? 'sem retries'
      : `${extraction.retries} retry com feedback`);

  return (
    <div
      className={`shadow-tag mb-[18px] border-[1.5px] border-edge bg-sheet transition-shadow ${
        expanded ? 'p-5' : 'hover:shadow-tag-md px-5 py-[11px]'
      }`}
    >
      <div
        className="flex cursor-pointer flex-wrap items-center gap-2.5 select-none"
        onClick={() => setExpanded((e) => !e)}
        title={expanded ? 'recolher' : 'expandir'}
      >
        <span className="w-3 flex-none text-[10px] text-muted">
          {expanded ? '▾' : '▸'}
        </span>
        <span className="text-[15.5px] font-bold">{doc.fileName}</span>
        {doc.type && (
          <span className="bg-ink px-2 py-[3px] text-[9.5px] font-bold tracking-[0.15em] uppercase text-sheet">
            {TYPE_TAG[doc.type]}
          </span>
        )}
        {doc.needsReview && (
          <span className="border-[1.5px] border-brand bg-brand-soft px-2 py-0.5 text-[9.5px] font-bold tracking-[0.15em] uppercase text-brand">
            CONFERIR
          </span>
        )}
        {doc.deduplicated && (
          <span
            className="text-[10.5px] tracking-wider uppercase text-muted"
            title="mesmo conteúdo já enviado antes"
          >
            reenvio
          </span>
        )}
        {!expanded && (
          <span className={`ml-auto text-[10px] font-bold tracking-[0.14em] ${mini.cls}`}>
            {mini.label}
          </span>
        )}
      </div>

      {expanded && (
        <div className="mt-1">
          <Track status={doc.status} />

          <div
            className="mt-3.5 flex items-center gap-3 opacity-85"
            title="sha-256 do conteúdo (chave de idempotência)"
          >
            <div className="barcode" aria-hidden="true" />
            <span className="font-mono text-[11.5px] tracking-[0.2em] text-muted">
              {formatTrackingCode(doc.sha256)}
            </span>
          </div>

          <div className="mt-3 border-t border-soft pt-2.5 font-mono text-[10.5px] text-muted">
            {doc.id}
            {extraction &&
              ` · ${extraction.model} · ${(
                extraction.promptTokens + extraction.completionTokens
              ).toLocaleString('pt-BR')} tokens · ${retriesLabel}`}
          </div>

          {doc.error && (
            <div className="mt-3.5 border-[1.5px] border-l-[5px] border-brand bg-brand-soft px-3 py-2.5 text-[13px]">
              <span className="mb-0.5 block text-[9.5px] font-bold tracking-[0.18em] uppercase text-brand">
                Ocorrência
              </span>
              {doc.error}
            </div>
          )}

          {extraction?.confidences && (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              <span className="w-full text-[9.5px] font-bold tracking-[0.18em] uppercase text-muted">
                Conferência
              </span>
              {Object.entries(extraction.confidences).map(([field, value]) => {
                const low = value < CONFIDENCE_THRESHOLD;
                return (
                  <span
                    key={field}
                    className={`border px-2 py-0.5 font-mono text-[11px] ${
                      low
                        ? 'border-brand bg-brand-soft text-brand'
                        : 'border-soft bg-paper text-muted'
                    }`}
                    title={low ? 'confiança baixa — conferir este campo' : undefined}
                  >
                    {field}{' '}
                    <b className={low ? 'font-bold text-brand' : 'font-bold text-ink'}>
                      {Math.round(value * 100)}%{low && ' ⚠'}
                    </b>
                  </span>
                );
              })}
            </div>
          )}

          {extraction && (
            <details
              className="mt-3.5"
              open={jsonOpen}
              onToggle={(e) => setJsonOpen(e.currentTarget.open)}
            >
              <summary className="w-fit cursor-pointer list-none border-b-2 border-brand pb-0.5 text-[10px] font-bold tracking-[0.18em] uppercase transition-colors select-none hover:text-brand [&::-webkit-details-marker]:hidden">
                conteúdo declarado ({Object.keys(extraction.data ?? {}).length}{' '}
                campos)
              </summary>
              <pre className="mt-3 overflow-x-auto border border-soft bg-paper p-3.5 font-mono text-xs leading-relaxed">
                {JSON.stringify(extraction.data, null, 2)}
              </pre>
            </details>
          )}

          {extraction && doc.status === 'DONE' && !reviewing && (
            <div className="mt-3.5">
              <button
                className={`btn ${doc.needsReview ? 'btn-primary' : ''}`}
                onClick={() => setReviewing(true)}
              >
                {doc.needsReview ? 'Conferir volume' : 'Retificar dados'}
              </button>
            </div>
          )}

          {reviewing && extraction && (
            <ReviewForm
              doc={doc}
              onCancel={() => setReviewing(false)}
              onSaved={(updated) => {
                onUpdated(updated);
                setReviewing(false);
              }}
              onToast={onToast}
            />
          )}
        </div>
      )}
    </div>
  );
}
