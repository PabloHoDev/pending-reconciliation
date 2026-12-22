CREATE TYPE "demo"."defeito_da_simulacao" AS ENUM('nenhum', 'extrato_filtrado', 'extrato_velho');--> statement-breakpoint
CREATE TABLE "demo"."simulacoes" (
	"execucao_id" uuid PRIMARY KEY NOT NULL,
	"dia" date NOT NULL,
	"defeito" "demo"."defeito_da_simulacao" NOT NULL,
	"assinatura" text NOT NULL,
	"protocolos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "simulacoes_mesma_simulacao" UNIQUE("dia","defeito","assinatura")
);
--> statement-breakpoint
ALTER TABLE "demo"."simulacoes" ADD CONSTRAINT "simulacoes_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- ADR-0013: a simulação que o visitante pede pela aplicação (#129) roda num papel próprio, com o que o motor precisa
-- para simular e nada da gravação: lê a carteira, os parceiros de fora e os protocolos; carrega o extrato em raw e
-- staging e registra a execução em audit, como o motor; e não escreve na CRP. O login da aplicação recebe o papel sem
-- herdar (`GRANT orv_simulacao TO <login> WITH INHERIT FALSE, SET TRUE`, no deploy), como o orv_cadastro
-- (ADR-0012): fora da simulação, ele não alcança raw nem staging.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orv_simulacao') THEN
    CREATE ROLE "orv_simulacao" NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "crp", "audit", "raw", "staging", "demo" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT ON "crp"."protocolos", "crp"."parceiros_carteira", "crp"."parceiros_fora" TO "orv_simulacao";--> statement-breakpoint
-- O extrato da gravação é a fonte da simulação; a simulação carrega o dela e apaga, como o motor, o que sai da janela
-- de 7 dias (o staging vai junto, em cascata).
GRANT SELECT, INSERT, DELETE ON ALL TABLES IN SCHEMA "raw" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON ALL TABLES IN SCHEMA "staging" TO "orv_simulacao";--> statement-breakpoint
-- audit: abre e fecha a execução, e o resto só recebe insert. As trilhas de alteração entram na assinatura do cache.
GRANT SELECT, INSERT, UPDATE ON "audit"."execucoes" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT, INSERT ON "audit"."funil", "audit"."avisos", "audit"."quebras_regra" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "audit"."funil_linhas" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT ON "audit"."alteracoes", "audit"."alteracoes_cadastro" TO "orv_simulacao";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "audit"."quebras_regra_id_seq" TO "orv_simulacao";--> statement-breakpoint
-- demo: o cache é da simulação (lê e insere, nunca altera); a aplicação lê para mostrar a lista. A limpeza das janelas
-- antigas do limite de taxa roda em toda execução do motor, a simulação inclusive.
GRANT SELECT, INSERT ON "demo"."simulacoes" TO "orv_simulacao";--> statement-breakpoint
GRANT SELECT ON "demo"."simulacoes" TO "orv_web";--> statement-breakpoint
GRANT SELECT, DELETE ON "demo"."limites" TO "orv_simulacao";
