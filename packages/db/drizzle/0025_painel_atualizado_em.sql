ALTER TABLE "audit"."execucoes" ADD COLUMN "painel_atualizado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit"."execucoes" ADD CONSTRAINT "execucoes_painel_so_de_gravacao" CHECK ("audit"."execucoes"."painel_atualizado_em" is null or ("audit"."execucoes"."modo" = 'gravacao' and "audit"."execucoes"."situacao" = 'gravada'));--> statement-breakpoint
-- As gravações de antes da coluna: a que terminou como `gravada` teve o refresh no fim dela, que é o terminada_em.
-- A que ficou com pendência continua nula (a próxima atualização do painel a fecha). Sem isso, o painel avisaria
-- pendência logo depois do db:migrate num banco já gravado.
UPDATE "audit"."execucoes" SET "painel_atualizado_em" = "terminada_em"
WHERE "modo" = 'gravacao' AND "situacao" = 'gravada' AND "terminada_em" IS NOT NULL;
