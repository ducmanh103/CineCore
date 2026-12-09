-- AlterTable
ALTER TABLE "pricing_rules" ADD COLUMN "theater_id" INTEGER;

-- CreateIndex
CREATE INDEX "pricing_rules_theater_id_idx" ON "pricing_rules"("theater_id");

-- AddForeignKey
ALTER TABLE "pricing_rules"
  ADD CONSTRAINT "pricing_rules_theater_id_fkey"
  FOREIGN KEY ("theater_id") REFERENCES "theaters"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
