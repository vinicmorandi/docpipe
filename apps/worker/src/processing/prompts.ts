import { DocumentTypeValue } from '@app/contracts';

/**
 * Todos os prompts do pipeline num arquivo só. Não é organização por gosto:
 * o `pnpm eval` versiona um fingerprint (sha256) DESTE arquivo junto de cada
 * rodada, e é isso que permite comparar acurácia entre versões de prompt.
 * Prompt espalhado por três serviços tornaria o fingerprint inútil.
 */

export const CLASSIFIER_SYSTEM_PROMPT = `You are a document classifier. Look at the attached document and classify it into exactly one of these types:
- "receipt": receipts, fiscal receipts, invoices from purchases (nota fiscal, cupom fiscal, recibo)
- "resume": CVs and resumes (currículo)
- "invoice": bills and utility invoices to be paid (fatura, boleto, conta de luz/água/telefone)
- "other": anything that does not clearly fit the types above

When in doubt between two types, prefer "other" over guessing.`;

export const CLASSIFIER_USER_PROMPT = 'Classify the attached document.';

export const EXTRACTION_SYSTEM_PROMPT = `You are a precise data extraction engine for documents.
Extract only what is actually written in the document. Never invent or infer
values beyond simple normalization (dates to ISO, currency to ISO 4217).
Use null for any field not present in the document.
For each top-level field, also report a confidence between 0 and 1:
1 = clearly and unambiguously present; lower it when the value is hard to read,
ambiguous, partially inferred, or missing (use 0 when you returned null).`;

/** Instruções específicas por tipo (os schemas vêm do registry compartilhado). */
export const TYPE_INSTRUCTIONS: Partial<Record<DocumentTypeValue, string>> = {
  receipt: `Extract the structured data from the attached receipt / fiscal document.
- issuedAt must be an ISO date (YYYY-MM-DD).
- currency must be an ISO 4217 code (e.g. BRL, USD); infer from context (R$ → BRL).
- items: one entry per line item; empty array if the document has no itemization.`,
  resume: `Extract the structured data from the attached resume/CV.
- experience dates as YYYY-MM (or YYYY if only the year is stated); endDate null for current jobs.
- skills: individual skills as listed, no rewording.`,
  invoice: `Extract the structured data from the attached bill/invoice to be paid.
- issuedAt and dueDate must be ISO dates (YYYY-MM-DD).
- currency must be an ISO 4217 code (e.g. BRL); infer from context (R$ → BRL).
- referencePeriod as YYYY-MM when the bill states a reference month.
- digitableLine: the numeric payment line (linha digitável) if present, digits and dots/spaces as printed.`,
};

/** Feedback do erro de validação reenviado ao modelo na segunda tentativa. */
export const validationFeedback = (
  previousAnswer: unknown,
  issues: string,
): string => `\n\nYour previous answer failed validation.
Previous answer: ${JSON.stringify(previousAnswer)}
Validation errors: ${issues}
Fix these errors and answer again following the schema exactly.`;
