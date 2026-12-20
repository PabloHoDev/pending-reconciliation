CREATE TYPE "audit"."operacao_do_cadastro" AS ENUM('inclusao', 'alteracao');--> statement-breakpoint
CREATE TYPE "audit"."tabela_do_cadastro" AS ENUM('equipe', 'parceiros_carteira', 'parceiros_fora');--> statement-breakpoint
CREATE TABLE "audit"."alteracoes_cadastro" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit"."alteracoes_cadastro_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"usuario" text NOT NULL,
	"tabela" "audit"."tabela_do_cadastro" NOT NULL,
	"registro" integer NOT NULL,
	"operacao" "audit"."operacao_do_cadastro" NOT NULL,
	"antes" jsonb,
	"depois" jsonb NOT NULL,
	"em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alteracoes_cadastro_antes_so_na_alteracao" CHECK (("audit"."alteracoes_cadastro"."operacao" = 'inclusao') = ("audit"."alteracoes_cadastro"."antes" is null))
);
--> statement-breakpoint
ALTER TABLE "crp"."parceiros_carteira" ADD COLUMN "ativo" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "alteracoes_cadastro_registro_idx" ON "audit"."alteracoes_cadastro" USING btree ("tabela","registro","em");--> statement-breakpoint

-- RN-13: o cadastro (equipe, carteira e parceiros de fora) é mantido pela gestão da CRP, num papel próprio, com o
-- menor privilégio para isso. O orv_web continua só com os campos das equipes (RN-09).
--
-- O login da aplicação recebe o papel sem herdar (`GRANT orv_cadastro TO <login> WITH INHERIT FALSE, SET TRUE`, no
-- deploy): fora das ações da gestão, ele não alcança o cadastro. A ação da gestão, já autorizada no servidor, abre a
-- transação com `SET LOCAL ROLE orv_cadastro` e `set_config('orv.usuario', <quem>, true)`.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orv_cadastro') THEN
    CREATE ROLE "orv_cadastro" NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint

-- A trilha do cadastro: o motor e a aplicação leem; o motor insere, como em todo audit; a gestão só insere, pelo
-- gatilho abaixo. Ninguém altera nem apaga.
GRANT SELECT, INSERT ON "audit"."alteracoes_cadastro" TO "orv_engine";--> statement-breakpoint
GRANT USAGE ON SEQUENCE "audit"."alteracoes_cadastro_id_seq" TO "orv_engine";--> statement-breakpoint
GRANT SELECT ON "audit"."alteracoes_cadastro" TO "orv_web";--> statement-breakpoint

-- orv_cadastro: lê o cadastro e as regiões; inclui analista, parceiro da carteira e parceiro de fora; altera só o
-- que muda num cadastro vivo (analista ativo ou não, analistas do parceiro, parceiro na carteira ou não). Nome,
-- região e cidade não mudam: o nome normalizado é a chave do funil (RN-01), e a região decide o hub.
-- Sem DELETE: o parceiro que sai fica com `ativo` falso, porque os protocolos dele apontam para ele.
-- Os aliases da revisão dos avisos (crp.parceiro_aliases) recebem as permissões na migration deles (#132).
GRANT USAGE ON SCHEMA "crp", "audit" TO "orv_cadastro";--> statement-breakpoint
GRANT SELECT ON "crp"."regioes", "crp"."filiais", "crp"."equipe", "crp"."parceiros_carteira", "crp"."parceiros_fora"
  TO "orv_cadastro";--> statement-breakpoint
GRANT INSERT ("nome", "equipe", "regiao"), UPDATE ("ativo") ON "crp"."equipe" TO "orv_cadastro";--> statement-breakpoint
GRANT INSERT ("nome", "nome_normalizado", "regiao", "cidade_hub", "analista_hub_id", "analista_central_id"),
  UPDATE ("analista_hub_id", "analista_central_id", "ativo")
  ON "crp"."parceiros_carteira" TO "orv_cadastro";--> statement-breakpoint
GRANT INSERT ("nome", "nome_normalizado") ON "crp"."parceiros_fora" TO "orv_cadastro";--> statement-breakpoint
GRANT INSERT ON "audit"."alteracoes_cadastro" TO "orv_cadastro";--> statement-breakpoint

-- RN-13: o parceiro ativo da carteira tem analistas ativos, o do hub da região dele e o da Central, e a cidade do
-- hub é a de uma filial da região. Sem isso o motor pararia no protocolo novo (RN-01), então o banco recusa antes,
-- para qualquer papel.
CREATE FUNCTION "crp"."conferir_cadastro_do_parceiro"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.ativo THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM crp.equipe e
    WHERE e.id = NEW.analista_hub_id AND e.equipe = 'hub' AND e.regiao = NEW.regiao AND e.ativo
  ) THEN
    RAISE EXCEPTION 'RN-13: o analista do hub do parceiro % tem que ser do hub de % e estar ativo', NEW.nome, NEW.regiao
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM crp.equipe e WHERE e.id = NEW.analista_central_id AND e.equipe = 'central' AND e.ativo
  ) THEN
    RAISE EXCEPTION 'RN-13: o analista da Central do parceiro % tem que ser da Central e estar ativo', NEW.nome
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM crp.filiais f WHERE f.regiao = NEW.regiao AND f.cidade = NEW.cidade_hub) THEN
    RAISE EXCEPTION 'RN-13: a cidade do hub do parceiro % tem que ser de uma filial de %', NEW.nome, NEW.regiao
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "parceiros_carteira_cadastro"
  BEFORE INSERT OR UPDATE ON "crp"."parceiros_carteira"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_cadastro_do_parceiro"();
--> statement-breakpoint

-- RN-13: o analista que ainda responde por um parceiro ativo da carteira não fica inativo. Primeiro a gestão troca
-- o analista do parceiro; depois inativa.
CREATE FUNCTION "crp"."conferir_analista_inativo"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parceiros integer;
BEGIN
  IF NEW.ativo OR NOT OLD.ativo THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO parceiros FROM crp.parceiros_carteira p
  WHERE p.ativo AND NEW.id IN (p.analista_hub_id, p.analista_central_id);
  IF parceiros > 0 THEN
    RAISE EXCEPTION 'RN-13: % ainda responde por % parceiro(s) da carteira: troque o analista antes de inativar',
      NEW.nome, parceiros
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "equipe_analista_inativo"
  BEFORE UPDATE OF "ativo" ON "crp"."equipe"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_analista_inativo"();
--> statement-breakpoint

-- RN-13: toda inclusão ou alteração da gestão (`orv_cadastro`, ou um login que o herde) vai para
-- audit.alteracoes_cadastro, com quem fez. O gatilho roda com a permissão de quem altera: a gestão tem INSERT na
-- trilha, e não UPDATE nem DELETE. A implantação e o dono do banco passam direto.
CREATE FUNCTION "crp"."registrar_alteracao_do_cadastro"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  da_gestao boolean := current_user = 'orv_cadastro' OR (
    pg_has_role(current_user, 'orv_cadastro', 'USAGE')
    AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  );
  usuario text := nullif(current_setting('orv.usuario', true), '');
BEGIN
  IF NOT da_gestao THEN
    RETURN NEW;
  END IF;
  IF usuario IS NULL THEN
    RAISE EXCEPTION 'RN-13: a alteração do cadastro precisa dizer quem a fez (orv.usuario)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  INSERT INTO audit.alteracoes_cadastro (usuario, tabela, registro, operacao, antes, depois)
  VALUES (
    usuario,
    TG_TABLE_NAME::audit.tabela_do_cadastro,
    NEW.id,
    CASE TG_OP WHEN 'INSERT' THEN 'inclusao' ELSE 'alteracao' END::audit.operacao_do_cadastro,
    CASE TG_OP WHEN 'UPDATE' THEN to_jsonb(OLD) END,
    to_jsonb(NEW)
  );
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "equipe_alteracao_do_cadastro"
  AFTER INSERT OR UPDATE ON "crp"."equipe"
  FOR EACH ROW EXECUTE FUNCTION "crp"."registrar_alteracao_do_cadastro"();
--> statement-breakpoint
CREATE TRIGGER "parceiros_carteira_alteracao_do_cadastro"
  AFTER INSERT OR UPDATE ON "crp"."parceiros_carteira"
  FOR EACH ROW EXECUTE FUNCTION "crp"."registrar_alteracao_do_cadastro"();
--> statement-breakpoint
CREATE TRIGGER "parceiros_fora_alteracao_do_cadastro"
  AFTER INSERT OR UPDATE ON "crp"."parceiros_fora"
  FOR EACH ROW EXECUTE FUNCTION "crp"."registrar_alteracao_do_cadastro"();
