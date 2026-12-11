CREATE SCHEMA "raw";
--> statement-breakpoint
CREATE SCHEMA "staging";
--> statement-breakpoint
CREATE TYPE "audit"."resultado_funil" AS ENUM('parceiro_fora_da_carteira', 'area_fora_do_funil', 'status_fora_do_funil', 'data_deposito_invalida', 'backlog', 'ano_sem_base', 'protocolo_invalido', 'ja_acompanhado', 'repetido', 'valor_ilegivel', 'novo');--> statement-breakpoint
CREATE TYPE "staging"."problema" AS ENUM('protocolo_invalido', 'parceiro_em_branco', 'area_em_branco', 'area_desconhecida', 'status_em_branco', 'status_desconhecido', 'valor_ilegivel', 'valor_nao_positivo', 'data_deposito_invalida', 'data_entrada_invalida', 'repetido');--> statement-breakpoint
CREATE TABLE "audit"."funil" (
	"execucao_id" uuid NOT NULL,
	"resultado" "audit"."resultado_funil" NOT NULL,
	"linhas" integer NOT NULL,
	CONSTRAINT "funil_execucao_id_resultado_pk" PRIMARY KEY("execucao_id","resultado"),
	CONSTRAINT "funil_linhas_nao_negativas" CHECK ("audit"."funil"."linhas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit"."funil_linhas" (
	"execucao_id" uuid NOT NULL,
	"linha" integer NOT NULL,
	"protocolo" text,
	"resultado" "audit"."resultado_funil" NOT NULL,
	CONSTRAINT "funil_linhas_execucao_id_linha_pk" PRIMARY KEY("execucao_id","linha")
);
--> statement-breakpoint
CREATE TABLE "raw"."extrato_linhas" (
	"extrato_id" uuid NOT NULL,
	"linha" integer NOT NULL,
	"campos" text[] NOT NULL,
	CONSTRAINT "extrato_linhas_extrato_id_linha_pk" PRIMARY KEY("extrato_id","linha")
);
--> statement-breakpoint
CREATE TABLE "raw"."extratos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"execucao_id" uuid NOT NULL,
	"dia_negocio" date NOT NULL,
	"arquivo" text NOT NULL,
	"sha256" text NOT NULL,
	"cabecalho" text[] NOT NULL,
	"linhas" integer NOT NULL,
	"carregado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extratos_execucao_id_unique" UNIQUE("execucao_id"),
	CONSTRAINT "extratos_sha256_formato" CHECK ("raw"."extratos"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "extratos_linhas_nao_negativas" CHECK ("raw"."extratos"."linhas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "staging"."extrato" (
	"extrato_id" uuid NOT NULL,
	"linha" integer NOT NULL,
	"protocolo" text,
	"parceiro" text,
	"parceiro_normalizado" text,
	"area" "crp"."area",
	"status" "crp"."status",
	"valor" numeric(14, 2),
	"data_deposito" date,
	"data_entrada" date,
	CONSTRAINT "extrato_extrato_id_linha_pk" PRIMARY KEY("extrato_id","linha")
);
--> statement-breakpoint
CREATE TABLE "staging"."problemas" (
	"extrato_id" uuid NOT NULL,
	"linha" integer NOT NULL,
	"codigo" "staging"."problema" NOT NULL,
	CONSTRAINT "problemas_extrato_id_linha_codigo_pk" PRIMARY KEY("extrato_id","linha","codigo")
);
--> statement-breakpoint
ALTER TABLE "audit"."funil" ADD CONSTRAINT "funil_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit"."funil_linhas" ADD CONSTRAINT "funil_linhas_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw"."extrato_linhas" ADD CONSTRAINT "extrato_linhas_extrato_id_extratos_id_fk" FOREIGN KEY ("extrato_id") REFERENCES "raw"."extratos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw"."extratos" ADD CONSTRAINT "extratos_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staging"."extrato" ADD CONSTRAINT "extrato_extrato_id_extratos_id_fk" FOREIGN KEY ("extrato_id") REFERENCES "raw"."extratos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staging"."problemas" ADD CONSTRAINT "problemas_extrato_id_linha_extrato_extrato_id_linha_fk" FOREIGN KEY ("extrato_id","linha") REFERENCES "staging"."extrato"("extrato_id","linha") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "funil_linhas_protocolo_idx" ON "audit"."funil_linhas" USING btree ("protocolo");--> statement-breakpoint
CREATE INDEX "extratos_dia_idx" ON "raw"."extratos" USING btree ("dia_negocio");--> statement-breakpoint

-- Permissões (docs/modelo-de-dados.md, seção 5). O motor carrega o extrato em raw e staging e grava o funil em
-- audit. Ele só apaga a janela de 7 dias de negócio (raw, staging e audit.funil_linhas); o resto da audit, nunca.
-- A aplicação lê o funil; raw e staging ficam fora do alcance dela e da leitura ad hoc.
GRANT USAGE ON SCHEMA "raw", "staging" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "raw" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "staging" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "audit"."funil", "audit"."funil_linhas" TO "orv_engine";--> statement-breakpoint
GRANT DELETE ON "audit"."funil_linhas" TO "orv_engine";--> statement-breakpoint
GRANT SELECT ON "audit"."funil", "audit"."funil_linhas" TO "orv_web";
