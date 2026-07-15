-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('RECEIPT', 'RESUME', 'INVOICE', 'OTHER');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "error" TEXT,
ADD COLUMN     "processed_at" TIMESTAMP(3),
ADD COLUMN     "type" "DocumentType";

-- CreateTable
CREATE TABLE "extraction_results" (
    "id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_tokens" INTEGER NOT NULL,
    "completion_tokens" INTEGER NOT NULL,
    "retries" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extraction_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "extraction_results_document_id_key" ON "extraction_results"("document_id");

-- AddForeignKey
ALTER TABLE "extraction_results" ADD CONSTRAINT "extraction_results_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
