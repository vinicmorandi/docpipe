import {
  docState,
  formatWhen,
  STATE_LABEL,
  STATE_PILL,
  TYPE_LABEL,
} from '../labels';
import type { DocumentResponse } from '../types';

interface Props {
  docs: DocumentResponse[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  emptyText: string;
}

export function DocumentList({ docs, selectedId, onSelect, emptyText }: Props) {
  if (docs.length === 0) {
    return (
      <p className="rounded-[10px] border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
        {emptyText}
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-1.5" aria-label="Documentos">
      {docs.map((doc) => {
        const state = docState(doc);
        const selected = doc.id === selectedId;
        return (
          <li key={doc.id}>
            <button
              type="button"
              onClick={() => onSelect(doc.id)}
              aria-current={selected ? 'true' : undefined}
              className={`flex w-full cursor-pointer flex-col gap-1 rounded-[10px] border px-3 py-2.5 text-left transition-colors ${
                selected
                  ? 'border-accent bg-panel shadow-[inset_3px_0_0_var(--color-accent)]'
                  : 'border-transparent hover:border-line hover:bg-panel'
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold">{doc.fileName}</span>
                <span
                  className={`flex-none rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_PILL[state]}`}
                >
                  {STATE_LABEL[state]}
                </span>
              </span>
              <span className="flex gap-2 text-xs text-muted">
                <span>{doc.type ? TYPE_LABEL[doc.type] : 'Sem tipo ainda'}</span>
                <span aria-hidden="true">·</span>
                <span>{formatWhen(doc.createdAt)}</span>
                {doc.deduplicated && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span title="mesmo conteúdo já enviado antes">reenvio</span>
                  </>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
