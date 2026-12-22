ALTER TYPE "audit"."tabela_do_cadastro" ADD VALUE 'parceiro_aliases';--> statement-breakpoint
CREATE TABLE "crp"."parceiro_aliases" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "crp"."parceiro_aliases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"parceiro_id" integer NOT NULL,
	"nome" text NOT NULL,
	"nome_normalizado" text NOT NULL,
	CONSTRAINT "parceiro_aliases_nome_normalizado_unique" UNIQUE("nome_normalizado")
);
--> statement-breakpoint
ALTER TABLE "crp"."parceiro_aliases" ADD CONSTRAINT "parceiro_aliases_parceiro_id_parceiros_carteira_id_fk" FOREIGN KEY ("parceiro_id") REFERENCES "crp"."parceiros_carteira"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parceiro_aliases_parceiro_idx" ON "crp"."parceiro_aliases" USING btree ("parceiro_id");--> statement-breakpoint

-- RN-13 (#132): o alias é a decisão "é dele" da revisão de um aviso de parecido (RN-11). O motor e a simulação leem
-- os aliases para o funil (RN-01, item 1); a aplicação lê para a tela do cadastro; a gestão inclui, pela ação de
-- revisão. Ninguém altera nem apaga: o alias de um parceiro que sai da carteira deixa de valer com ele.
GRANT SELECT, INSERT, UPDATE ON "crp"."parceiro_aliases" TO "orv_engine";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "crp"."parceiro_aliases_id_seq" TO "orv_engine";--> statement-breakpoint
GRANT SELECT ON "crp"."parceiro_aliases" TO "orv_web", "orv_simulacao";--> statement-breakpoint
GRANT SELECT, INSERT ("parceiro_id", "nome", "nome_normalizado") ON "crp"."parceiro_aliases" TO "orv_cadastro";--> statement-breakpoint

-- RN-13: um nome normalizado tem um lugar só no cadastro. O alias com o nome de um parceiro da carteira ou de fora
-- seria ambíguo no funil, e o parceiro (da carteira ou de fora) com o nome de um alias também. O banco recusa os
-- dois lados, para qualquer papel.
CREATE FUNCTION "crp"."conferir_nome_do_alias"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'parceiro_aliases' THEN
    IF EXISTS (SELECT 1 FROM crp.parceiros_carteira p WHERE p.nome_normalizado = NEW.nome_normalizado)
      OR EXISTS (SELECT 1 FROM crp.parceiros_fora f WHERE f.nome_normalizado = NEW.nome_normalizado) THEN
      RAISE EXCEPTION 'RN-13: % já é parceiro do cadastro e não pode ser alias', NEW.nome_normalizado
        USING ERRCODE = 'unique_violation';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM crp.parceiro_aliases a WHERE a.nome_normalizado = NEW.nome_normalizado) THEN
    RAISE EXCEPTION 'RN-13: % já é alias de um parceiro da carteira', NEW.nome_normalizado
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "parceiro_aliases_nome"
  BEFORE INSERT OR UPDATE OF "nome_normalizado" ON "crp"."parceiro_aliases"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_nome_do_alias"();
--> statement-breakpoint
CREATE TRIGGER "parceiros_carteira_nome_de_alias"
  BEFORE INSERT OR UPDATE OF "nome_normalizado" ON "crp"."parceiros_carteira"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_nome_do_alias"();
--> statement-breakpoint
CREATE TRIGGER "parceiros_fora_nome_de_alias"
  BEFORE INSERT OR UPDATE OF "nome_normalizado" ON "crp"."parceiros_fora"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_nome_do_alias"();
--> statement-breakpoint

-- RN-13: a inclusão de alias pela gestão vai para a trilha do cadastro, com quem fez, como as outras tabelas dele.
CREATE TRIGGER "parceiro_aliases_alteracao_do_cadastro"
  AFTER INSERT OR UPDATE ON "crp"."parceiro_aliases"
  FOR EACH ROW EXECUTE FUNCTION "crp"."registrar_alteracao_do_cadastro"();
