ALTER TABLE "audit"."execucoes" ADD COLUMN "anomalia_confirmada_por" text;--> statement-breakpoint
ALTER TABLE "audit"."execucoes" ADD CONSTRAINT "execucoes_confirmacao_so_de_anomalia" CHECK ("audit"."execucoes"."anomalia_confirmada_por" is null or ("audit"."execucoes"."modo" = 'gravacao'
        and "audit"."execucoes"."situacao" in ('gravada', 'gravada_com_pendencia_painel')
        and ("audit"."execucoes"."anomalia" ->> 'anomala')::boolean and length(trim("audit"."execucoes"."anomalia_confirmada_por")) > 0));