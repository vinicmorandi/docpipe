import { useState } from 'react';
import { ApiError, reviewDocument } from '../api';
import type { DocumentResponse, ZodIssueLite } from '../types';

const CONFIDENCE_THRESHOLD = 0.7;

interface Props {
  doc: DocumentResponse;
  onSaved: (doc: DocumentResponse) => void;
  onCancel: () => void;
  onToast: (kind: 'ok' | 'err', text: string) => void;
}

/** A validação dos dados é da API (schema Zod do tipo); aqui só exibimos os issues. */
export function ReviewForm({ doc, onSaved, onCancel, onToast }: Props) {
  const [text, setText] = useState(() =>
    JSON.stringify(doc.extraction?.data ?? {}, null, 2),
  );
  const [issues, setIssues] = useState<ZodIssueLite[]>([]);
  const [saving, setSaving] = useState(false);

  const lowFields = doc.extraction?.confidences
    ? Object.entries(doc.extraction.confidences)
        .filter(([, v]) => v < CONFIDENCE_THRESHOLD)
        .map(([k]) => k)
    : [];

  const submit = async () => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
      setIssues([
        {
          path: [],
          message: `JSON inválido — ${error instanceof Error ? error.message : error}`,
        },
      ]);
      return;
    }

    setSaving(true);
    setIssues([]);
    try {
      const updated = await reviewDocument(doc.id, parsed);
      onSaved(updated);
      onToast('ok', 'Conferência registrada — exigência baixada');
    } catch (error) {
      if (error instanceof ApiError && error.issues?.length) {
        setIssues(error.issues);
      } else {
        onToast(
          'err',
          `Falha ao registrar: ${error instanceof Error ? error.message : error}`,
        );
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3.5 border-t-[1.5px] border-dashed border-soft pt-3.5">
      <div className="mb-2 text-[10px] font-bold tracking-[0.18em] uppercase">
        Conferência do conteúdo declarado
      </div>
      {lowFields.length > 0 && (
        <div className="mb-2.5 font-mono text-[11px] uppercase text-brand">
          em exigência: {lowFields.join(' · ')}
        </div>
      )}
      <textarea
        className="min-h-[220px] w-full resize-y border-[1.5px] border-edge bg-paper p-3 font-mono text-xs leading-relaxed outline-none transition-colors focus:border-brand"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        disabled={saving}
      />
      {issues.length > 0 && (
        <div className="mt-3 border-[1.5px] border-l-[5px] border-brand bg-brand-soft px-3 py-2.5 font-mono text-[11.5px] leading-[1.8]">
          {issues.map((issue, i) => (
            <div key={i}>
              ✗{' '}
              {issue.path.length > 0 && (
                <b className="text-brand">{issue.path.join('.')}: </b>
              )}
              {issue.message}
            </div>
          ))}
        </div>
      )}
      <div className="mt-3.5 flex gap-2.5">
        <button className="btn btn-primary" onClick={submit} disabled={saving}>
          {saving ? 'Registrando…' : 'Registrar conferência'}
        </button>
        <button className="btn" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
