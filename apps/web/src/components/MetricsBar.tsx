import type { Metrics } from '../types';

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`m-0 text-[15px] font-semibold tabular-nums ${tone ?? ''}`}>{value}</dd>
    </div>
  );
}

export function MetricsBar({ metrics }: { metrics: Metrics | null }) {
  if (!metrics) {
    return <p className="m-0 text-xs text-muted">Métricas indisponíveis.</p>;
  }

  const tokens = metrics.tokens.prompt + metrics.tokens.completion;
  const deadLetters = metrics.deadLetter?.messages ?? 0;

  return (
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 rounded-[10px] border border-line bg-panel p-4">
      <Stat label="Documentos" value={metrics.documents.total.toLocaleString('pt-BR')} />
      <Stat
        label="Para conferir"
        value={metrics.documents.needsReview.toLocaleString('pt-BR')}
        tone={metrics.documents.needsReview > 0 ? 'text-warn-ink' : undefined}
      />
      <Stat label="Tokens" value={tokens.toLocaleString('pt-BR')} />
      <Stat label="Custo estimado" value={`US$ ${metrics.estimatedCostUsd.toFixed(4)}`} />
      {/* Fila terminal: só aparece quando tem algo nela, que não é o normal. */}
      {deadLetters > 0 && (
        <Stat label="Na fila de falhas" value={deadLetters.toLocaleString('pt-BR')} tone="text-bad" />
      )}
    </dl>
  );
}
