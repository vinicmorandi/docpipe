/**
 * Contrato do adapter de storage de objetos. A implementação concreta
 * (MinIO via SDK S3-compatible) entra na etapa 1/2. Em produção, o mesmo
 * contrato aponta pro S3 sem mudar o pipeline.
 */
export interface StoragePort {
  /** Sobe um objeto e devolve a chave usada. */
  put(key: string, body: Buffer, contentType?: string): Promise<string>;

  /** Baixa um objeto pela chave. */
  get(key: string): Promise<Buffer>;
}

/** Token de injeção do NestJS para o adapter de storage. */
export const STORAGE_PORT = Symbol('STORAGE_PORT');
