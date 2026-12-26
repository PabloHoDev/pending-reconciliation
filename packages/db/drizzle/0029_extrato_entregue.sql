CREATE TABLE "erp"."extrato_entregue" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"dia" date NOT NULL,
	"arquivo" text NOT NULL,
	"csv" text NOT NULL,
	CONSTRAINT "extrato_entregue_uma_linha" CHECK ("erp"."extrato_entregue"."id" = 1)
);
--> statement-breakpoint
-- A caixa de saída do ERP (#139) é do gerador, como o resto de erp.*: o motor nunca lê erp, só o CSV que o gerador
-- escreve a partir daqui (`npm run synth -- --exportar`).
GRANT SELECT, INSERT, UPDATE, DELETE ON "erp"."extrato_entregue" TO "orv_synth";
