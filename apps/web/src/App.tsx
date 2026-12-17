import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDocument, getMetrics, listDocuments, uploadDocument } from './api';
import { DocumentList } from './components/DocumentList';
import { DocumentViewer } from './components/DocumentViewer';
import { DropZone } from './components/DropZone';
import { FieldPanel } from './components/FieldPanel';
import { MetricsBar } from './components/MetricsBar';
import { docState, TYPE_LABEL, type DocState } from './labels';
import type { DocumentResponse, DocumentType, Metrics } from './types';

const POLL_MS = 2000;
// Documento preso na fila (ex.: worker parado) não merece polling eterno.
const MAX_POLLS = 90; // ~3 minutos
const PAGE_SIZE = 30;
const MAX_LIMIT = 100; // teto do GET /documents

type StateFilter = 'all' | DocState;
type TypeFilter = 'all' | DocumentType;

const STATE_FILTERS: { key: StateFilter; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'review', label: 'Para conferir' },
  { key: 'processing', label: 'Processando' },
  { key: 'failed', label: 'Com falha' },
];

interface Toast {
  id: number;
  kind: 'ok' | 'err';
  text: string;
}

const isReviewable = (doc: DocumentResponse) => docState(doc) === 'review';

export function App() {
  const [docs, setDocs] = useState<DocumentResponse[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [uploading, setUploading] = useState(false);
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
      // Abre na primeira pendência de conferência; sem nenhuma, no mais recente.
      setSelectedId((current) => current ?? (history.find(isReviewable) ?? history[0])?.id ?? null);
      // Retoma o acompanhamento de documentos que ficaram no meio do caminho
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
      setSelectedId(doc.id);
      if (doc.status === 'DONE' || doc.status === 'FAILED') {
        // Dedup de doc já processado: a resposta do POST não traz a extraction
        upsertDoc(await getDocument(doc.id));
        void refreshMetrics();
      } else {
        pollUntilDone(doc.id);
      }
    } catch (error) {
      showToast('err', `Não deu para enviar: ${error instanceof Error ? error.message : error}`);
    } finally {
      setUploading(false);
    }
  };

  const visible = docs.filter(
    (doc) =>
      (stateFilter === 'all' || docState(doc) === stateFilter) &&
      (typeFilter === 'all' || doc.type === typeFilter),
  );
  const canLoadMore = docs.length >= limit && limit < MAX_LIMIT;
  const selected = docs.find((d) => d.id === selectedId) ?? null;

  // Fila de conferência, na ordem da lista: é o que o "‹ ›" e o "Salvar e
  // próximo" percorrem.
  const queue = useMemo(() => docs.filter(isReviewable), [docs]);
  const queueIndex = selected ? queue.findIndex((d) => d.id === selected.id) : -1;

  const nextInQueue = (fromId: string | null): string | null => {
    const others = queue.filter((d) => d.id !== fromId);
    if (others.length === 0) return null;
    const at = queue.findIndex((d) => d.id === fromId);
    // o próximo depois do atual; se o atual não está na fila, o primeiro
    return (at === -1 ? others[0] : (queue[at + 1] ?? others[0])).id;
  };

  const step = (delta: 1 | -1) => {
    if (queue.length === 0) return;
    const at = queueIndex === -1 ? (delta === 1 ? -1 : 0) : queueIndex;
    const next = queue[(at + delta + queue.length) % queue.length];
    setSelectedId(next.id);
  };

  return (
    <div className="flex min-h-screen flex-col lg:h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-bar px-5 py-3 text-[#f3f5f7]">
        <div className="flex items-baseline gap-3.5">
          <h1 className="m-0 text-base font-bold">docpipe</h1>
          <span className="text-[13px] text-bar-muted">Mesa de revisão</span>
        </div>

        <div className="flex items-center gap-2 text-sm">
          <button
            type="button"
            aria-label="Documento anterior para conferir"
            className="h-10 w-10 cursor-pointer rounded-lg border border-bar-line bg-transparent text-lg text-[#f3f5f7] disabled:opacity-40"
            onClick={() => step(-1)}
            disabled={queue.length === 0}
          >
            ‹
          </button>
          <span className="min-w-[10ch] text-center tabular-nums" aria-live="polite">
            {queue.length === 0
              ? 'Nada para conferir'
              : queueIndex === -1
                ? `${queue.length} para conferir`
                : `${queueIndex + 1} de ${queue.length} para conferir`}
          </span>
          <button
            type="button"
            aria-label="Próximo documento para conferir"
            className="h-10 w-10 cursor-pointer rounded-lg border border-bar-line bg-transparent text-lg text-[#f3f5f7] disabled:opacity-40"
            onClick={() => step(1)}
            disabled={queue.length === 0}
          >
            ›
          </button>
        </div>

        <a
          href="/api"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[13px] text-bar-muted hover:text-white"
        >
          API (Swagger) ↗
        </a>
      </header>

      <main className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[300px_minmax(0,1fr)_minmax(360px,420px)]">
        <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto" aria-label="Documentos enviados">
          <DropZone onFile={handleUpload} busy={uploading} />

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar por situação">
              {STATE_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={stateFilter === f.key}
                  onClick={() => setStateFilter(f.key)}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-[13px] transition-colors ${
                    stateFilter === f.key
                      ? 'border-ink bg-ink text-white'
                      : 'border-line bg-panel text-muted hover:text-ink'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              Tipo
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
                className="flex-1 rounded-lg border border-line bg-panel px-2 py-1.5 text-[13px] text-ink"
              >
                <option value="all">Todos</option>
                {(Object.keys(TYPE_LABEL) as DocumentType[]).map((type) => (
                  <option key={type} value={type}>
                    {TYPE_LABEL[type]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <DocumentList
            docs={visible}
            selectedId={selectedId}
            onSelect={setSelectedId}
            emptyText={docs.length === 0 ? 'Nenhum documento enviado ainda.' : 'Nenhum documento com esses filtros.'}
          />

          {canLoadMore && (
            <button
              type="button"
              className="btn"
              onClick={() => setLimit((l) => Math.min(l + PAGE_SIZE, MAX_LIMIT))}
            >
              Carregar mais
            </button>
          )}

          <MetricsBar metrics={metrics} />
        </aside>

        <DocumentViewer doc={selected} />

        <FieldPanel
          doc={selected}
          hasNext={nextInQueue(selected?.id ?? null) !== null}
          onSkip={() => setSelectedId(nextInQueue(selected?.id ?? null))}
          onSaved={(updated, goNext) => {
            const next = goNext ? nextInQueue(updated.id) : null;
            upsertDoc(updated);
            void refreshMetrics();
            if (next) setSelectedId(next);
          }}
          onToast={showToast}
        />
      </main>

      <div className="fixed right-5 bottom-5 z-50 flex max-w-[360px] flex-col gap-2.5" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`animate-slidein rounded-lg border-l-4 bg-ink px-4 py-3 text-[13px] text-white shadow-lg ${
              toast.kind === 'ok' ? 'border-ok' : 'border-bad'
            }`}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
