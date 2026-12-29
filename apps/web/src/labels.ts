import type { DocumentResponse, DocumentType } from './types';

/** Mesmo limiar do worker: abaixo dele o documento vai para conferência. */
export const CONFIDENCE_THRESHOLD = 0.7;

export const TYPE_LABEL: Record<DocumentType, string> = {
  RECEIPT: 'Recibo',
  RESUME: 'Currículo',
  INVOICE: 'Fatura',
  OTHER: 'Outro',
};

/** Nomes dos campos dos schemas de extração (libs/contracts) em português. */
const FIELD_LABEL: Record<string, string> = {
  merchantName: 'Estabelecimento',
  merchantTaxId: 'CNPJ/CPF do emitente',
  issuerName: 'Emitente',
  issuerTaxId: 'CNPJ do emitente',
  customerName: 'Cliente',
  referencePeriod: 'Período de referência',
  issuedAt: 'Emissão',
  dueDate: 'Vencimento',
  totalAmount: 'Total',
  currency: 'Moeda',
  digitableLine: 'Linha digitável',
  items: 'Itens',
  fullName: 'Nome',
  email: 'E-mail',
  phone: 'Telefone',
  location: 'Local',
  summary: 'Resumo',
  skills: 'Habilidades',
  experience: 'Experiência',
  education: 'Formação',
};

export const fieldLabel = (key: string): string =>
  FIELD_LABEL[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2');

/** Formato que o schema exige, mostrado como dica no campo. */
const FIELD_HINT: Record<string, string> = {
  issuedAt: 'AAAA-MM-DD',
  dueDate: 'AAAA-MM-DD',
  currency: 'código ISO, ex.: BRL',
  referencePeriod: 'AAAA-MM',
};

export const fieldHint = (key: string): string | undefined => FIELD_HINT[key];

/** Campos numéricos que podem chegar null (aí não dá para inferir pelo valor). */
export const NUMBER_FIELDS = new Set(['totalAmount']);

export type DocState = 'review' | 'ready' | 'processing' | 'failed';

export function docState(doc: DocumentResponse): DocState {
  if (doc.status === 'FAILED') return 'failed';
  if (doc.status !== 'DONE') return 'processing';
  return doc.needsReview ? 'review' : 'ready';
}

export const STATE_LABEL: Record<DocState, string> = {
  review: 'Para conferir',
  ready: 'Pronto',
  processing: 'Processando',
  failed: 'Falhou',
};

export const STATE_PILL: Record<DocState, string> = {
  review: 'bg-warn-soft text-warn-ink',
  ready: 'bg-ok-soft text-ok',
  processing: 'bg-sunk text-muted animate-pulse',
  failed: 'bg-bad-soft text-bad',
};

export const formatBytes = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;

export const formatWhen = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
