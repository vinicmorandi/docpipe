import { useState } from 'react';
import { formatBytes, TYPE_LABEL } from '../labels';
import type { DocumentResponse } from '../types';

/** O arquivo original, lado a lado com os campos extraídos. */
export function DocumentViewer({ doc }: { doc: DocumentResponse | null }) {
  // A chave por id zera o estado de erro ao trocar de documento.
  return (
    <section
      aria-label="Documento"
      className="flex min-h-[420px] min-w-0 flex-col gap-3 rounded-[10px] border border-line bg-panel p-4 lg:min-h-0"
    >
      {doc ? (
        <Preview key={doc.id} doc={doc} />
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-md bg-sunk p-8 text-center text-sm text-muted">
          Envie um documento ou escolha um na lista para ver o original aqui.
        </div>
      )}
    </section>
  );
}

function Preview({ doc }: { doc: DocumentResponse }) {
  const [failed, setFailed] = useState(false);
  const src = `/documents/${doc.id}/file`;
  const isPdf = doc.mimeType === 'application/pdf';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
        <span className="min-w-0 truncate">
          <span className="font-semibold text-ink">{doc.fileName}</span>
          {' · '}
          {doc.type ? TYPE_LABEL[doc.type] : 'sem tipo'}
          {' · '}
          {formatBytes(doc.sizeBytes)}
        </span>
        <a href={src} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-dark">
          Abrir em nova aba ↗
        </a>
      </div>

      <div className="relative flex flex-1 overflow-hidden rounded-md border border-line-soft bg-sunk">
        {failed ? (
          <p className="m-auto p-8 text-center text-sm text-muted">
            Não deu para carregar o arquivo original.
          </p>
        ) : isPdf ? (
          <iframe
            src={`${src}#view=FitH`}
            title={`Arquivo original: ${doc.fileName}`}
            className="h-[70vh] w-full border-0 lg:h-full"
          />
        ) : (
          <img
            src={src}
            alt={`Arquivo original: ${doc.fileName}`}
            onError={() => setFailed(true)}
            className="m-auto max-h-[70vh] max-w-full object-contain lg:max-h-full"
          />
        )}
      </div>
    </>
  );
}
