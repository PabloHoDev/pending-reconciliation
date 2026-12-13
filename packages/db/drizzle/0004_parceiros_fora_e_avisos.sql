CREATE TYPE "audit"."tipo_aviso" AS ENUM('parceiro_parecido', 'ano_sem_base');--> statement-breakpoint
CREATE TABLE "audit"."avisos" (
	"execucao_id" uuid NOT NULL,
	"linha" integer NOT NULL,
	"tipo" "audit"."tipo_aviso" NOT NULL,
	"protocolo" text,
	"detalhe" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "avisos_execucao_id_linha_tipo_pk" PRIMARY KEY("execucao_id","linha","tipo")
);
--> statement-breakpoint
CREATE TABLE "crp"."parceiros_fora" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crp"."parceiros_fora_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"nome" text NOT NULL,
	"nome_normalizado" text NOT NULL,
	CONSTRAINT "parceiros_fora_nome_normalizado_unique" UNIQUE("nome_normalizado")
);
--> statement-breakpoint
ALTER TABLE "audit"."avisos" ADD CONSTRAINT "avisos_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "avisos_tipo_idx" ON "audit"."avisos" USING btree ("tipo");--> statement-breakpoint
-- Permissões das tabelas novas (sem ALTER DEFAULT PRIVILEGES: cada migration concede o que cria).
-- O motor lê os parceiros de fora conhecidos; a implantação, que roda como orv_engine, os grava. Avisos ficam para
-- sempre, como audit.funil: sem DELETE para ninguém. A aplicação só lê.
GRANT SELECT, INSERT, UPDATE ON "crp"."parceiros_fora", "audit"."avisos" TO "orv_engine";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "crp"."parceiros_fora_id_seq" TO "orv_engine";--> statement-breakpoint
GRANT SELECT ON "crp"."parceiros_fora", "audit"."avisos" TO "orv_web";
