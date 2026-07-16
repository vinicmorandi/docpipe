import type { DocumentResponse, Metrics, ZodIssueLite } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issues?: ZodIssueLite[],
  ) {
    super(message);
  }
}

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, options);
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    issues?: ZodIssueLite[];
  };
  if (!res.ok) {
    throw new ApiError(
      body.message ?? `HTTP ${res.status}`,
      res.status,
      body.issues,
    );
  }
  return body as T;
}

export const uploadDocument = (file: File): Promise<DocumentResponse> => {
  const form = new FormData();
  form.append('file', file);
  return api<DocumentResponse>('/documents', { method: 'POST', body: form });
};

export const getDocument = (id: string): Promise<DocumentResponse> =>
  api<DocumentResponse>(`/documents/${id}`);

export const listDocuments = (limit = 30): Promise<DocumentResponse[]> =>
  api<DocumentResponse[]>(`/documents?limit=${limit}`);

export const reviewDocument = (
  id: string,
  data: Record<string, unknown>,
): Promise<DocumentResponse> =>
  api<DocumentResponse>(`/documents/${id}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });

export const getMetrics = (): Promise<Metrics> => api<Metrics>('/metrics');
