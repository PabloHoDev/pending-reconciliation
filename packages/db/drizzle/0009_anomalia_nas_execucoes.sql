-- Anomalia de volume de cada execução (seção 4, ADR-0007), calculada pelo motor. Nula nas recusadas.
ALTER TABLE "audit"."execucoes" ADD COLUMN "anomalia" jsonb;
