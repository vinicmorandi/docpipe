-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "needs_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "extraction_results" ADD COLUMN     "confidences" JSONB;

-- CreateTable
CREATE TABLE "reviews" (
    "id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "original_data" JSONB NOT NULL,
    "corrected_data" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
