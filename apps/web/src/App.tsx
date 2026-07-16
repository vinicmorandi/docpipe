import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDocument,
  getMetrics,
  listDocuments,
  uploadDocument,
} from './api';
import { DocumentCard } from './components/DocumentCard';
import { DropZone } from './components/DropZone';
import { MetricsBar } from './components/MetricsBar';
import type { DocumentResponse, DocumentType, Metrics } from './types';

const POLL_MS = 2000;
// Volume preso na fila (ex.: worker parado) não merece polling eterno.
const MAX_POLLS = 90; // ~3 minutos
const PAGE_SIZE = 30;
const MAX_LIMIT = 100; // teto do GET /documents

type StatusFilter = 'ALL' | 'TRANSIT' | 'DELIVERED' | 'LOST' | 'REVIEW';
type TypeFilter = 'ALL' | DocumentType;

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'TODOS' },
  { key: 'TRANSIT', label: 'EM TRÂNSITO' },
  { key: 'DELIVERED', label: 'ENTREGUES' },
  { key: 'LOST', label: 'EXTRAVIADOS' },
  { key: 'REVIEW', label: 'CONFERIR' },
];

const TYPE_FILTERS: { key: TypeFilter; label: string }[] = [
  { key: 'ALL', label: 'TODOS' },
  { key: 'RECEIPT', label: 'RECIBO' },
  { key: 'RESUME', label: 'CURRÍCULO' },
  { key: 'INVOICE', label: 'FATURA' },
  { key: 'OTHER', label: 'OUTRO' },
];

interface Toast {
  id: number;
  kind: 'ok' | 'err';
  text: string;
}

export function App() {
  const [docs, setDocs] = useState<DocumentResponse[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [uploading, setUploading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const timers = useRef(new Map<string, ReturnType<typeof setInterval>>());
  const toastSeq = useRef(0);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const refreshMetrics = useCallback(async () => {
    try {
      setMetrics(await getMetrics());
    } catch {
      setMetrics(null);
    }
  }, []);

  const upsertDoc = useCallback((doc: DocumentResponse) => {
    setDocs((prev) => {
      const i = prev.findIndex((d) => d.id === doc.id);
      if (i === -1) return [doc, ...prev];
      const next = [...prev];
      next[i] = { ...doc, deduplicated: doc.deduplicated ?? prev[i].deduplicated };
      return next;
    });
  }, []);

  const pollUntilDone = useCallback(
    (id: string) => {
      if (timers.current.has(id)) return;
      let attempts = 0;
      const timer = setInterval(async () => {
        if (++attempts > MAX_POLLS) {
          clearInterval(timer);
          timers.current.delete(id);
          return;
        }
        try {
          const doc = await getDocument(id);
          upsertDoc(doc);
          if (doc.status === 'DONE' || doc.status === 'FAILED') {
            clearInterval(timer);
            timers.current.delete(id);
            void refreshMetrics();
          }
        } catch {
          clearInterval(timer);
          timers.current.delete(id);
        }
      }, POLL_MS);
      timers.current.set(id, timer);
    },
    [refreshMetrics, upsertDoc],
  );

  const loadHistory = useCallback(async () => {
    try {
      const history = await listDocuments(limit);
      setDocs((prev) =>
        history.map((doc) => ({
          ...doc,
          deduplicated: prev.find((p) => p.id === doc.id)?.deduplicated,
        })),
      );
      // Retoma o rastreio de volumes que ficaram no meio do caminho
      history
        .filter((d) => d.status === 'QUEUED' || d.status === 'PROCESSING')
        .forEach((d) => pollUntilDone(d.id));
    } catch {
      setDocs([]);
    }
  }, [pollUntilDone, limit]);

  useEffect(() => {
    void refreshMetrics();
    void loadHistory();
  }, [refreshMetrics, loadHistory]);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearInterval(t));
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const doc = await uploadDocument(file);
      upsertDoc(doc);
      if (doc.status === 'DONE' || doc.status === 'FAILED') {
        // Dedup de doc já processado: a resposta do POST não traz a extraction
        upsertDoc(await getDocument(doc.id));
        void refreshMetrics();
      } else {
        pollUntilDone(doc.id);
      }
    } catch (error) {
      showToast(
        'err',
        `Falha no recebimento: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      setUploading(false);
    }
  };

  const matchesFilters = (doc: DocumentResponse): boolean => {
    const statusOk =
      statusFilter === 'ALL' ||
      (statusFilter === 'TRANSIT' &&
        (doc.status === 'QUEUED' || doc.status === 'PROCESSING')) ||
      (statusFilter === 'DELIVERED' && doc.status === 'DONE') ||
      (statusFilter === 'LOST' && doc.status === 'FAILED') ||
      (statusFilter === 'REVIEW' && doc.needsReview);
    const typeOk = typeFilter === 'ALL' || doc.type === typeFilter;
    return statusOk && typeOk;
  };

  const visible = docs.filter(matchesFilters);
  const canLoadMore = docs.length >= limit && limit < MAX_LIMIT;

  return (
    <div className="mx-auto max-w-[780px] px-6 pt-11 pb-20">
      <header className="flex items-end justify-between border-b-[3px] border-ink pb-4">
        <h1 className="flex items-center gap-2.5 text-[34px] leading-none font-bold tracking-wide uppercase">
          <span className="inline-block h-3.5 w-3.5 bg-brand" aria-hidden="true" />
          <span>
            doc<span className="text-brand">pipe</span>
          </span>
        </h1>
        <a
          href="/api"
          target="_blank"
          rel="noopener noreferrer"
          className="pb-0.5 font-mono text-[11.5px] tracking-wider text-muted hover:text-brand"
        >
          SWAGGER ↗
        </a>
      </header>
      <p className="mt-3.5 mb-9 max-w-[56ch] text-sm text-muted">
        Recibos, currículos e faturas entram como volumes; saem classificados,
        extraídos e validados. Rastreie cada etapa abaixo.
      </p>

      <DropZone onFile={handleUpload} busy={uploading} />

      <div className="mb-3.5 flex items-center gap-2.5 text-[11px] font-bold tracking-[0.2em] uppercase after:flex-1 after:border-t-[1.5px] after:border-soft after:content-['']">
        Registro de volumes
      </div>

      <div className="mb-5 flex flex-wrap justify-between gap-x-5 gap-y-2">
        {[
          { filters: STATUS_FILTERS, active: statusFilter, set: setStatusFilter },
          { filters: TYPE_FILTERS, active: typeFilter, set: setTypeFilter },
        ].map((group, gi) => (
          <div key={gi} className="flex flex-wrap gap-1.5">
            {group.filters.map((f) => (
              <button
                key={f.key}
                className={`cursor-pointer border-[1.5px] px-[11px] py-1 text-[10px] font-bold tracking-[0.12em] uppercase transition ${
                  group.active === f.key
                    ? 'border-ink bg-ink text-sheet'
                    : 'border-transparent text-muted hover:border-edge hover:text-ink'
                }`}
                onClick={() => (group.set as (k: string) => void)(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="border-[1.5px] border-dashed border-soft py-7 text-center text-[11px] tracking-[0.18em] uppercase text-muted">
          {docs.length === 0
            ? 'Nenhum volume registrado'
            : 'Nenhum volume com esses critérios'}
        </p>
      ) : (
        visible.map((doc, index) => (
          <DocumentCard
            key={doc.id}
            doc={doc}
            defaultExpanded={
              index < 2 ||
              doc.status === 'QUEUED' ||
              doc.status === 'PROCESSING' ||
              doc.needsReview
            }
            onUpdated={(updated) => {
              upsertDoc(updated);
              void refreshMetrics();
            }}
            onToast={showToast}
          />
        ))
      )}

      {canLoadMore && (
        <div className="my-2 text-center">
          <button
            className="btn"
            onClick={() => setLimit((l) => Math.min(l + PAGE_SIZE, MAX_LIMIT))}
          >
            Carregar mais
          </button>
        </div>
      )}

      <MetricsBar metrics={metrics} />

      <div className="fixed right-5 bottom-5 z-50 flex max-w-[360px] flex-col gap-2.5">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`animate-slidein shadow-toast border-l-4 bg-ink px-4 py-3 font-mono text-[11.5px] leading-relaxed text-sheet ${
              toast.kind === 'ok' ? 'border-ok' : 'border-brand'
            }`}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
