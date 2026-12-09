-- Papéis do banco com menor privilégio (RN-09, docs/modelo-de-dados.md, seção 5).
--
-- São papéis de grupo, sem login. O usuário que conecta (um por aplicação, com senha fora do Git) é criado no
-- deploy e só recebe a participação: `GRANT orv_web TO <usuario>`. Papéis valem para o servidor inteiro, por isso
-- a criação é idempotente.
--
-- Cada migration que cria tabela ou schema concede, ali mesmo, o que cada papel pode fazer nela. Não há
-- `ALTER DEFAULT PRIVILEGES`: permissão nova é sempre explícita e passa pelo teste `papeis.test.ts`.
DO $$
DECLARE
  papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['orv_synth', 'orv_engine', 'orv_web', 'orv_readonly'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', papel);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint

-- orv_engine: lê e escreve em crp e audit. Sem DELETE nem TRUNCATE: protocolo não some, muda de destino.
GRANT USAGE ON SCHEMA "crp", "audit" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "crp" TO "orv_engine";--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "audit" TO "orv_engine";--> statement-breakpoint
GRANT USAGE ON ALL SEQUENCES IN SCHEMA "crp" TO "orv_engine";--> statement-breakpoint

-- orv_web: lê crp e audit; no protocolo, só altera os campos das equipes (RN-09).
-- `INSERT` em audit.alteracoes entra com a tabela, na Etapa 4 (#7).
GRANT USAGE ON SCHEMA "crp", "audit" TO "orv_web";--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "crp" TO "orv_web";--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "audit" TO "orv_web";--> statement-breakpoint
GRANT UPDATE ("analista_hub", "estagio_hub", "obs_hub", "analista_central", "estagio_central", "obs_central")
  ON "crp"."protocolos" TO "orv_web";--> statement-breakpoint

-- orv_synth escreve em erp.* e orv_readonly lê analytics.*: os dois schemas ainda não existem, e as permissões
-- chegam com eles (Etapas 1 e 5). Até lá, esses papéis não alcançam nada.

-- Controle otimista: toda alteração de protocolo sobe a versao e carimba atualizado_em. Fica no banco porque o
-- orv_web não tem (nem deve ter) UPDATE nessas colunas; quem edita filtra por `versao = <a que leu>` e, se outro
-- chegou antes, não altera linha nenhuma.
CREATE FUNCTION "crp"."protocolos_nova_versao"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.versao := OLD.versao + 1;
  NEW.atualizado_em := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "protocolos_nova_versao" BEFORE UPDATE ON "crp"."protocolos"
  FOR EACH ROW EXECUTE FUNCTION "crp"."protocolos_nova_versao"();
