import type { Metrics } from './../types';

const NUM = 'font-din text-[15px] font-bold text-ink';

export function MetricsBar({ metrics }: { metrics: Metrics | null }) {
  return (
    <div className="shadow-tag relative mt-[52px] flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 border-[1.5px] border-edge bg-sheet px-5 pt-[18px] pb-3.5 font-mono text-[11px] text-muted">
      <span className="font-din absolute -top-2 left-3 bg-sheet px-2 text-[10px] font-bold tracking-[0.18em] uppercase text-brand">
        Manifesto
      </span>
      {!metrics ? (
        <span>métricas indisponíveis</span>
      ) : (
        <>
          <span>
            <b className={NUM}>{metrics.documents.total}</b> volumes
          </span>
          <span>·</span>
          <span>
            <b className={NUM}>{metrics.documents.byStatus.DONE ?? 0}</b>{' '}
            entregues
          </span>
          {metrics.documents.needsReview > 0 && (
            <>
              <span>·</span>
              <span>
                <b className={NUM}>{metrics.documents.needsReview}</b> p/
                conferência
              </span>
            </>
          )}
          <span>·</span>
          <span>
            <b className={NUM}>
              {(
                metrics.tokens.prompt + metrics.tokens.completion
              ).toLocaleString('pt-BR')}
            </b>{' '}
            tokens
          </span>
          <span>·</span>
          <span>
            ≈{' '}
            <b className={NUM}>US$ {metrics.estimatedCostUsd.toFixed(4)}</b>
          </span>
          {/* Fila terminal: some quando está zerada, que é o normal. */}
          {(metrics.deadLetter?.messages ?? 0) > 0 && (
            <>
              <span>·</span>
              <span className="text-brand">
                <b className={NUM}>{metrics.deadLetter.messages}</b> extraviados
              </span>
            </>
          )}
        </>
      )}
    </div>
  );
}
