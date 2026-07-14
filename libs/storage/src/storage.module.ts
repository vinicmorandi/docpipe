import { Module } from '@nestjs/common';
import { MinioStorageService } from './minio-storage.service';
import { STORAGE_PORT } from './storage.port';

@Module({
  providers: [{ provide: STORAGE_PORT, useClass: MinioStorageService }],
  exports: [STORAGE_PORT],
})
export class StorageModule {}
