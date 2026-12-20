CREATE SCHEMA "demo";
--> statement-breakpoint
CREATE TYPE "demo"."acao_limitada" AS ENUM('simulacao', 'edicao', 'download');--> statement-breakpoint
CREATE TABLE "demo"."limites" (
	"acao" "demo"."acao_limitada" NOT NULL,
	"chave" text NOT NULL,
	"janela_inicio" timestamp with time zone NOT NULL,
	"contagem" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "limites_acao_chave_janela_inicio_pk" PRIMARY KEY("acao","chave","janela_inicio"),
	CONSTRAINT "limites_chave_e_hmac" CHECK ("demo"."limites"."chave" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "limites_contagem_positiva" CHECK ("demo"."limites"."contagem" > 0)
);
--> statement-breakpoint

-- ADR-0004, item 1: a aplicação conta (insere e soma) e lê a contagem; o motor apaga as janelas antigas na execução
-- diária. Ninguém mais alcança o schema demo. O UPDATE da aplicação é só na contagem: chave, ação e janela de uma
-- linha nunca mudam depois de inseridas.
GRANT USAGE ON SCHEMA "demo" TO "orv_web", "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("contagem") ON "demo"."limites" TO "orv_web";--> statement-breakpoint
GRANT SELECT, DELETE ON "demo"."limites" TO "orv_engine";
