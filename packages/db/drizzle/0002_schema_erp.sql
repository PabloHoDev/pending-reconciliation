CREATE SCHEMA "erp";
--> statement-breakpoint
CREATE TYPE "erp"."area" AS ENUM('TRIAGEM_FINANCEIRA', 'APOIO_RELACIONAMENTO', 'RELACIONAMENTO_PARCEIRO', 'AUDITORIA', 'CONFERENCIA_PAGAMENTOS', 'CONTAS_A_PAGAR', 'CONFERENCIA_FISCAL');--> statement-breakpoint
CREATE TYPE "erp"."status" AS ENUM('ABERTO', 'RECUSADO', 'ENCERRADO', 'CONTESTADO');--> statement-breakpoint
CREATE TABLE "erp"."calendario" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"semente" integer NOT NULL,
	"inicio" date NOT NULL,
	"dia_negocio_atual" date NOT NULL,
	CONSTRAINT "calendario_uma_linha" CHECK ("erp"."calendario"."id" = 1),
	CONSTRAINT "calendario_dia_apos_inicio" CHECK ("erp"."calendario"."dia_negocio_atual" >= "erp"."calendario"."inicio")
);
--> statement-breakpoint
CREATE TABLE "erp"."defeitos_programados" (
	"dia" date PRIMARY KEY NOT NULL,
	"defeito" text NOT NULL,
	CONSTRAINT "defeitos_programados_conhecido" CHECK ("erp"."defeitos_programados"."defeito" in ('extrato_filtrado', 'extrato_velho'))
);
--> statement-breakpoint
CREATE TABLE "erp"."gabaritos" (
	"dia" date PRIMARY KEY NOT NULL,
	"arquivo" text NOT NULL,
	"gabarito" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp"."parceiros" (
	"codigo" text PRIMARY KEY NOT NULL,
	"nome" text NOT NULL,
	CONSTRAINT "parceiros_nome_unique" UNIQUE("nome")
);
--> statement-breakpoint
CREATE TABLE "erp"."repasses" (
	"protocolo" text PRIMARY KEY NOT NULL,
	"parceiro" text NOT NULL,
	"nome_digitado" text NOT NULL,
	"area" "erp"."area" NOT NULL,
	"status" "erp"."status" NOT NULL,
	"valor" numeric(14, 2) NOT NULL,
	"data_deposito" date NOT NULL,
	"data_entrada" date NOT NULL,
	"travado" boolean NOT NULL,
	"semente_ruido" bigint NOT NULL,
	"reabre_em" date,
	"dias_no_fim" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "repasses_valor_positivo" CHECK ("erp"."repasses"."valor" > 0),
	CONSTRAINT "repasses_deposito_antes_da_entrada" CHECK ("erp"."repasses"."data_deposito" <= "erp"."repasses"."data_entrada")
);
--> statement-breakpoint
ALTER TABLE "erp"."repasses" ADD CONSTRAINT "repasses_parceiro_parceiros_codigo_fk" FOREIGN KEY ("parceiro") REFERENCES "erp"."parceiros"("codigo") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "repasses_parceiro_idx" ON "erp"."repasses" USING btree ("parceiro");--> statement-breakpoint

-- Permissões (docs/modelo-de-dados.md, seção 5): só o gerador escreve no ERP, inclusive apagando o repasse que saiu
-- do extrato. O motor, a aplicação e a leitura ad hoc não alcançam o erp: o motor só conhece o CSV.
GRANT USAGE ON SCHEMA "erp" TO "orv_synth";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "erp" TO "orv_synth";
