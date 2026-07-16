/** Storage de objetos. Local: MinIO; em produção o mesmo contrato aponta pro S3. */
export interface StoragePort {
  /** Sobe um objeto e devolve a chave usada. */
  put(key: string, body: Buffer, contentType?: string): Promise<string>;

  /** Baixa um objeto pela chave. */
  get(key: string): Promise<Buffer>;
}

export const STORAGE_PORT = Symbol('STORAGE_PORT');
