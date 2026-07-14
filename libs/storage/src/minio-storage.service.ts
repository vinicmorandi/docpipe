import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import { StoragePort } from './storage.port';

/**
 * Adapter MinIO (S3-compatible). Em produção, o mesmo contrato aponta pro S3:
 * só muda endpoint/credenciais — nada no pipeline sabe qual storage está atrás.
 */
@Injectable()
export class MinioStorageService implements StoragePort, OnModuleInit {
  private readonly logger = new Logger(MinioStorageService.name);
  private readonly client: Minio.Client;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    this.client = new Minio.Client({
      endPoint: config.get<string>('MINIO_ENDPOINT', 'localhost'),
      port: parseInt(config.get<string>('MINIO_PORT', '9000'), 10),
      useSSL: config.get<string>('MINIO_USE_SSL', 'false') === 'true',
      accessKey: config.get<string>('MINIO_ACCESS_KEY', ''),
      secretKey: config.get<string>('MINIO_SECRET_KEY', ''),
    });
    this.bucket = config.get<string>('MINIO_BUCKET', 'documents');
  }

  async onModuleInit(): Promise<void> {
    const exists = await this.client.bucketExists(this.bucket);
    if (!exists) {
      await this.client.makeBucket(this.bucket);
      this.logger.log(`Bucket "${this.bucket}" criado`);
    }
    this.logger.log(`Storage pronto (bucket "${this.bucket}")`);
  }

  async put(key: string, body: Buffer, contentType?: string): Promise<string> {
    await this.client.putObject(
      this.bucket,
      key,
      body,
      body.length,
      contentType ? { 'Content-Type': contentType } : undefined,
    );
    return key;
  }

  async get(key: string): Promise<Buffer> {
    const stream = await this.client.getObject(this.bucket, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  }
}
