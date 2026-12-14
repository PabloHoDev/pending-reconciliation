CREATE TYPE "audit"."campo_obrigatorio" AS ENUM('area', 'status');--> statement-breakpoint
CREATE TYPE "audit"."origem_alteracao" AS ENUM('motor', 'usuario');--> statement-breakpoint
CREATE TYPE "audit"."origem_quebra" AS ENUM('extrato', 'crp');--> statement-breakpoint
ALTER TYPE "audit"."tipo_aviso" ADD VALUE 'reaberto';--> statement-breakpoint
ALTER TYPE "audit"."tipo_aviso" ADD VALUE 'repetido';--> statement-breakpoint
CREATE TABLE "audit"."alteracoes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit"."alteracoes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"origem" "audit"."origem_alteracao" NOT NULL,
	"execucao_id" uuid,
	"usuario" text,
	"protocolo" text NOT NULL,
	"campo" text NOT NULL,
	"antes" text,
	"depois" text,
	"em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alteracoes_quem_alterou" CHECK (("audit"."alteracoes"."origem" = 'motor' and "audit"."alteracoes"."execucao_id" is not null and "audit"."alteracoes"."usuario" is null)
        or ("audit"."alteracoes"."origem" = 'usuario' and "audit"."alteracoes"."usuario" is not null and "audit"."alteracoes"."execucao_id" is null)),
	CONSTRAINT "alteracoes_mudou_algo" CHECK ("audit"."alteracoes"."antes" is distinct from "audit"."alteracoes"."depois")
);
--> statement-breakpoint
CREATE TABLE "audit"."quebras_regra" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit"."quebras_regra_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"execucao_id" uuid NOT NULL,
	"protocolo" text NOT NULL,
	"campo" "audit"."campo_obrigatorio" NOT NULL,
	"origem" "audit"."origem_quebra" NOT NULL,
	"linha" integer,
	CONSTRAINT "quebras_regra_linha_do_extrato" CHECK (("audit"."quebras_regra"."origem" = 'extrato') = ("audit"."quebras_regra"."linha" is not null))
);
--> statement-breakpoint
CREATE TABLE "crp"."protocolos_historico" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crp"."protocolos_historico_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"protocolo" text NOT NULL,
	"area" "crp"."area",
	"status" "crp"."status",
	"fase" "crp"."fase" GENERATED ALWAYS AS (case
  when area = 'AUDITORIA' then 'EM_AUDITORIA'::crp.fase
  when area = 'TRIAGEM_FINANCEIRA' and status in ('ABERTO', 'RECUSADO') then 'TRIAGEM_FINANCEIRA'::crp.fase
  when area in ('CONFERENCIA_PAGAMENTOS', 'CONTAS_A_PAGAR', 'CONFERENCIA_FISCAL')
    and status in ('ABERTO', 'ENCERRADO', 'CONTESTADO') then 'CONCLUIDO'::crp.fase
  when area in ('RELACIONAMENTO_PARCEIRO', 'APOIO_RELACIONAMENTO')
    and status in ('ENCERRADO', 'CONTESTADO') then 'CONCLUIDO'::crp.fase
  else 'EM_TRATATIVA'::crp.fase
end) STORED NOT NULL,
	"destino" "crp"."destino" NOT NULL,
	"valido_de" date NOT NULL,
	"valido_ate" date,
	"execucao_id" uuid,
	CONSTRAINT "protocolos_historico_periodo_valido" CHECK ("crp"."protocolos_historico"."valido_ate" is null or "crp"."protocolos_historico"."valido_ate" > "crp"."protocolos_historico"."valido_de")
);
--> statement-breakpoint
ALTER TABLE "audit"."alteracoes" ADD CONSTRAINT "alteracoes_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit"."quebras_regra" ADD CONSTRAINT "quebras_regra_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crp"."protocolos_historico" ADD CONSTRAINT "protocolos_historico_protocolo_protocolos_protocolo_fk" FOREIGN KEY ("protocolo") REFERENCES "crp"."protocolos"("protocolo") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crp"."protocolos_historico" ADD CONSTRAINT "protocolos_historico_execucao_id_execucoes_id_fk" FOREIGN KEY ("execucao_id") REFERENCES "audit"."execucoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alteracoes_protocolo_idx" ON "audit"."alteracoes" USING btree ("protocolo","em");--> statement-breakpoint
CREATE INDEX "alteracoes_execucao_idx" ON "audit"."alteracoes" USING btree ("execucao_id");--> statement-breakpoint
CREATE INDEX "quebras_regra_execucao_idx" ON "audit"."quebras_regra" USING btree ("execucao_id");--> statement-breakpoint
CREATE INDEX "quebras_regra_protocolo_idx" ON "audit"."quebras_regra" USING btree ("protocolo");--> statement-breakpoint
CREATE UNIQUE INDEX "protocolos_historico_um_periodo_aberto" ON "crp"."protocolos_historico" USING btree ("protocolo") WHERE "crp"."protocolos_historico"."valido_ate" is null;--> statement-breakpoint
CREATE INDEX "protocolos_historico_protocolo_idx" ON "crp"."protocolos_historico" USING btree ("protocolo","valido_de");--> statement-breakpoint
-- Permissões das tabelas novas (sem ALTER DEFAULT PRIVILEGES: cada migration concede o que cria).
-- O motor fecha e abre períodos do histórico (UPDATE só ali). Alterações e quebras são trilha: só recebem insert,
-- como os avisos, e ninguém apaga. A aplicação só lê; as alterações das equipes chegam com ela (Etapa 6).
GRANT SELECT, INSERT, UPDATE ON "crp"."protocolos_historico" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT ON "audit"."alteracoes", "audit"."quebras_regra" TO "orv_engine";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "crp"."protocolos_historico_id_seq", "audit"."alteracoes_id_seq", "audit"."quebras_regra_id_seq" TO "orv_engine";--> statement-breakpoint
GRANT SELECT ON "crp"."protocolos_historico", "audit"."alteracoes", "audit"."quebras_regra" TO "orv_web";
