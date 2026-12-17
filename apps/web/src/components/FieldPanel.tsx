import { useMemo, useState } from 'react';
import { ApiError, reviewDocument } from '../api';
import {
  CONFIDENCE_THRESHOLD,
  docState,
  fieldHint,
  fieldLabel,
  NUMBER_FIELDS,
  TYPE_LABEL,
} from '../labels';
import type { DocumentResponse, ZodIssueLite } from '../types';

interface Props {
  doc: DocumentResponse | null;
  /** Existe outro documento na fila de conferência depois deste. */
  hasNext: boolean;
  onSaved: (doc: DocumentResponse, goNext: boolean) => void;
  onSkip: () => void;
  onToast: (kind: 'ok' | 'err', text: string) => void;
}

/** Painel da direita: os campos extraídos, prontos para conferir e corrigir. */
export function FieldPanel(props: Props) {
  const { doc } = props;
  return (
    <section
      aria-label="Campos extraídos"
      className="flex min-w-0 flex-col gap-4 rounded-[10px] border border-line bg-panel p-5 lg:overflow-y-auto"
    >
      {!doc ? (
        <p className="m-0 text-sm text-muted">Nenhum documento selecionado.</p>
      ) : doc.status === 'DONE' && doc.extraction ? (
        // key: trocar de documento recomeça o formulário do zero
        <ReviewForm key={`${doc.id}:${doc.updatedAt}`} {...props} doc={doc} />
      ) : (
        <Status doc={doc} />
      )}
    </section>
  );
}

function Status({ doc }: { doc: DocumentResponse }) {
  const state = docState(doc);

  if (state === 'failed') {
    return (
      <>
        <Heading title="Processamento falhou" subtitle={doc.fileName} />
        <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-sm">
          <p className="m-0 mb-1 font-semibold text-bad">Motivo</p>
          <p className="m-0">{doc.error ?? 'Sem detalhe do erro.'}</p>
        </div>
        <p className="m-0 text-sm text-muted">
          Enviar o mesmo arquivo de novo tenta processar outra vez.
        </p>
      </>
    );
  }

  if (doc.status === 'DONE') {
    // Tipo sem schema de extração (OTHER): classificado, nada para conferir.
    return (
      <Heading
        title={doc.type ? TYPE_LABEL[doc.type] : 'Documento processado'}
        subtitle="Este tipo de documento não tem campos para extrair."
      />
    );
  }

  const steps = [
    { label: 'Recebido', done: true },
    { label: 'Classificando e extraindo', done: false, current: true },
    { label: 'Validação e campos para conferir', done: false },
  ];

  return (
    <>
      <Heading title="Processando" subtitle="Os campos aparecem aqui assim que a extração terminar." />
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {steps.map((step) => (
          <li key={step.label} className="flex items-center gap-2.5 text-sm">
            <span
              aria-hidden="true"
              className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-[11px] ${
                step.done
                  ? 'bg-accent text-white'
                  : step.current
                    ? 'animate-pulse border-2 border-accent'
                    : 'border border-line'
              }`}
            >
              {step.done ? '✓' : ''}
            </span>
            <span className={step.done || step.current ? 'text-ink' : 'text-muted'}>{step.label}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div>
      <h2 className="m-0 text-[19px] font-semibold">{title}</h2>
      {subtitle && <p className="m-0 mt-1 text-sm text-muted">{subtitle}</p>}
    </div>
  );
}

type Kind = 'string' | 'number' | 'list' | 'json';

interface Field {
  key: string;
  kind: Kind;
  original: unknown;
  confidence: number | null;
}

const kindOf = (key: string, value: unknown): Kind => {
  if (typeof value === 'number' || (value === null && NUMBER_FIELDS.has(key))) return 'number';
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return 'list';
  if (value !== null && typeof value === 'object') return 'json';
  return 'string';
};

const toText = (kind: Kind, value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (kind === 'list') return (value as string[]).join('\n');
  if (kind === 'json') return JSON.stringify(value, null, 2);
  return String(value);
};

/** "1.480,00", "1480,00" e "1480.00" viram 1480. Texto que não é número segue
 *  como texto, e o schema da API devolve o erro no campo certo. */
const parseNumber = (text: string): number | string => {
  const raw = text.trim().replace(/\s/g, '');
  const normalized =
    raw.includes(',') && raw.includes('.')
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw.replace(',', '.');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : text;
};

class FieldError extends Error {
  constructor(
    readonly key: string,
    message: string,
  ) {
    super(message);
  }
}

const fromText = (field: Field, text: string): unknown => {
  if (field.kind === 'list') {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }
  if (field.kind === 'json') {
    try {
      return JSON.parse(text);
    } catch {
      throw new FieldError(field.key, 'JSON inválido');
    }
  }
  if (text.trim() === '') return null;
  return field.kind === 'number' ? parseNumber(text) : text;
};

function ReviewForm({ doc, hasNext, onSaved, onSkip, onToast }: Props & { doc: DocumentResponse }) {
  const extraction = doc.extraction!;

  const fields = useMemo<Field[]>(
    () =>
      Object.entries(extraction.data ?? {}).map(([key, value]) => ({
        key,
        kind: kindOf(key, value),
        original: value,
        confidence: extraction.confidences?.[key] ?? null,
      })),
    [extraction],
  );

  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, toText(f.kind, f.original)])),
  );
  const [issues, setIssues] = useState<ZodIssueLite[]>([]);
  const [saving, setSaving] = useState(false);

  const low = fields.filter((f) => f.confidence !== null && f.confidence < CONFIDENCE_THRESHOLD);
  const dirty = fields.some((f) => values[f.key] !== toText(f.kind, f.original));
  const needsReview = doc.needsReview;
  const typeLabel = doc.type ? TYPE_LABEL[doc.type].toLowerCase() : 'documento';

  const issuesFor = (key: string) => issues.filter((issue) => issue.path[0] === key);
  const generalIssues = issues.filter(
    (issue) => issue.path.length === 0 || !fields.some((f) => f.key === issue.path[0]),
  );

  const submit = async (goNext: boolean) => {
    let data: Record<string, unknown>;
    try {
      data = Object.fromEntries(fields.map((f) => [f.key, fromText(f, values[f.key] ?? '')]));
    } catch (error) {
      if (error instanceof FieldError) {
        setIssues([{ path: [error.key], message: error.message }]);
        return;
      }
      throw error;
    }

    setSaving(true);
    setIssues([]);
    try {
      const updated = await reviewDocument(doc.id, data);
      onToast('ok', needsReview ? 'Conferência salva.' : 'Correção salva.');
      onSaved(updated, goNext);
    } catch (error) {
      if (error instanceof ApiError && error.issues?.length) {
        setIssues(error.issues);
      } else {
        onToast('err', `Não deu para salvar: ${error instanceof Error ? error.message : error}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const subtitle = !needsReview
    ? 'Conferido. Você ainda pode corrigir algum campo.'
    : low.length === 0
      ? 'Marcado para conferência.'
      : low.length === 1
        ? '1 campo ficou abaixo de 70% de confiança.'
        : `${low.length} campos ficaram abaixo de 70% de confiança.`;

  const tokens = extraction.promptTokens + extraction.completionTokens;

  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(needsReview && hasNext);
      }}
    >
      <Heading title={`${needsReview ? 'Conferir' : 'Dados do'} ${typeLabel}`} subtitle={subtitle} />

      {fields.map((field) => {
        const id = `field-${field.key}`;
        const isLow = field.confidence !== null && field.confidence < CONFIDENCE_THRESHOLD;
        const fieldIssues = issuesFor(field.key);
        const invalid = fieldIssues.length > 0;
        const hint = fieldHint(field.key);
        const multiline = field.kind === 'list' || field.kind === 'json';
        const className = `field-input ${field.kind !== 'string' ? 'font-mono' : ''} ${
          invalid ? 'invalid' : isLow ? 'low' : ''
        }`;
        const common = {
          id,
          className,
          value: values[field.key] ?? '',
          disabled: saving,
          'aria-invalid': invalid || undefined,
          'aria-describedby': invalid ? `${id}-error` : undefined,
          onChange: (e: { target: { value: string } }) =>
            setValues((prev) => ({ ...prev, [field.key]: e.target.value })),
        };

        return (
          <div key={field.key} className="flex flex-col gap-1.5">
            <label
              htmlFor={id}
              className={`flex justify-between gap-3 text-[13px] ${isLow ? 'text-warn-ink' : 'text-muted'}`}
            >
              <span>
                {fieldLabel(field.key)}
                {field.kind === 'list' && <span className="text-muted"> · um por linha</span>}
              </span>
              {field.confidence !== null && (
                <span className={isLow ? 'font-semibold' : 'text-ok'}>
                  {Math.round(field.confidence * 100)}%
                </span>
              )}
            </label>
            {multiline ? (
              <textarea
                {...common}
                rows={field.kind === 'json' ? 6 : 4}
                spellCheck={false}
                className={`${className} resize-y text-[13px] leading-relaxed`}
              />
            ) : (
              <input {...common} placeholder={hint} inputMode={field.kind === 'number' ? 'decimal' : undefined} />
            )}
            {invalid && (
              <p id={`${id}-error`} className="m-0 text-[13px] text-bad">
                {fieldIssues
                  .map((issue) =>
                    issue.path.length > 1 ? `${issue.path.slice(1).join('.')}: ${issue.message}` : issue.message,
                  )
                  .join(' · ')}
              </p>
            )}
          </div>
        );
      })}

      {generalIssues.length > 0 && (
        <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] text-bad">
          {generalIssues.map((issue, i) => (
            <p key={i} className="m-0">
              {issue.path.length > 0 && <b>{issue.path.join('.')}: </b>}
              {issue.message}
            </p>
          ))}
        </div>
      )}

      <p className="m-0 text-[13px] text-muted">
        A correção passa pelo mesmo schema da extração, e o original fica guardado.
      </p>

      <p className="m-0 font-mono text-[11px] text-muted">
        {extraction.model} · {tokens.toLocaleString('pt-BR')} tokens ·{' '}
        {extraction.retries === 0 ? 'sem retry' : `${extraction.retries} retry com feedback`}
      </p>

      <div className="mt-auto flex flex-wrap gap-2.5 pt-2">
        {needsReview ? (
          <>
            <button type="submit" className="btn btn-primary min-h-[46px] flex-[2]" disabled={saving}>
              {saving ? 'Salvando…' : hasNext ? 'Salvar e próximo' : 'Salvar conferência'}
            </button>
            {hasNext && (
              <button type="button" className="btn min-h-[46px] flex-1" onClick={onSkip} disabled={saving}>
                Pular
              </button>
            )}
          </>
        ) : (
          <button type="submit" className="btn btn-primary min-h-[46px] flex-1" disabled={saving || !dirty}>
            {saving ? 'Salvando…' : 'Salvar correção'}
          </button>
        )}
      </div>
    </form>
  );
}
