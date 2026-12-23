-- ADR-0014: o operador (#133) programa defeitos do ERP pela aplicação. O papel tem só isso: lê o calendário, para
-- saber que dia é hoje, e lê, insere e apaga os defeitos programados. A aplicação confere o ID do GitHub antes de
-- entrar nele e só aceita dia depois do atual. O login da aplicação recebe o papel sem herdar
-- (`GRANT orv_operador TO <login> WITH INHERIT FALSE, SET TRUE`, no deploy), como o orv_cadastro (ADR-0012): fora da
-- ação do operador, ele não alcança o erp.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orv_operador') THEN
    CREATE ROLE "orv_operador" NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "erp" TO "orv_operador";--> statement-breakpoint
GRANT SELECT ON "erp"."calendario" TO "orv_operador";--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "erp"."defeitos_programados" TO "orv_operador";
