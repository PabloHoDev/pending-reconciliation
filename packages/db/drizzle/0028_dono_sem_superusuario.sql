-- O banco do ar (#159): na Neon, quem migra é o dono do banco, que não é superusuário. Ele cria os papéis orv_* com
-- CREATEROLE, e desde o Postgres 16 isso o deixa membro de cada um só com ADMIN: sem SET e sem herdar. Dois efeitos,
-- que o superusuário dos testes e do CI não via:
--
-- 1. O dono não entrava nos papéis por SET ROLE, e o motor, o gerador, a implantação e o seed rodam assim. Ele passa a
--    ter SET em cada papel, sem herdar: os privilégios de um papel só valem depois do SET ROLE, como para o login da
--    aplicação. O dono já é dono de todas as tabelas, então isso não lhe dá nada que ele não tivesse. Num servidor em
--    que quem migra é superusuário (a máquina, os testes e o CI), não muda nada.
-- 2. Os gatilhos da aplicação (0016 e 0019) reconheciam a aplicação por pg_has_role(..., 'MEMBER'), e o dono é membro
--    do orv_web, mesmo só com ADMIN. Passam a usar 'USAGE', como o do cadastro (0017): é da aplicação quem escreve com
--    os privilégios do orv_web, por SET ROLE ou herdando (o login da Vercel, #138).
--
-- Papel novo entra na lista do bloco abaixo, ou numa migration própria com o mesmo GRANT.
DO $$
DECLARE
  papel text;
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RETURN;
  END IF;
  FOREACH papel IN ARRAY ARRAY[
    'orv_synth', 'orv_engine', 'orv_web', 'orv_readonly', 'orv_cadastro', 'orv_simulacao', 'orv_operador'
  ] LOOP
    EXECUTE format('GRANT %I TO %I WITH INHERIT FALSE, SET TRUE', papel, current_user);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "crp"."conferir_estagio_da_equipe"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  da_aplicacao boolean := current_user = 'orv_web' OR (
    pg_has_role(current_user, 'orv_web', 'USAGE')
    AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  );
BEGIN
  IF NOT da_aplicacao THEN
    RETURN NEW;
  END IF;
  IF NEW.estagio_hub IS NOT DISTINCT FROM OLD.estagio_hub
     AND NEW.estagio_central IS NOT DISTINCT FROM OLD.estagio_central THEN
    RETURN NEW;
  END IF;
  IF OLD.destino <> 'acompanhamento' THEN
    RAISE EXCEPTION 'RN-12: o estágio do protocolo % só muda no acompanhamento (está em %)', OLD.protocolo, OLD.destino
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.estagio_hub IS DISTINCT FROM OLD.estagio_hub
        AND NEW.estagio_hub IN ('ESTORNO AO PARCEIRO', 'DOSSIÊ ENVIADO'))
     OR (NEW.estagio_central IS DISTINCT FROM OLD.estagio_central
        AND NEW.estagio_central IN ('FINALIZADO')) THEN
    RAISE EXCEPTION 'RN-12: o estágio do arquivo é gravado só pelo motor (protocolo %)', OLD.protocolo
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "crp"."registrar_alteracao_da_equipe"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  da_aplicacao boolean := current_user = 'orv_web' OR (
    pg_has_role(current_user, 'orv_web', 'USAGE')
    AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  );
  usuario text := nullif(current_setting('orv.usuario', true), '');
BEGIN
  IF NOT da_aplicacao THEN
    RETURN NULL;
  END IF;
  IF usuario IS NULL THEN
    RAISE EXCEPTION 'RN-09: a edição do protocolo % precisa dizer quem a fez (orv.usuario)', NEW.protocolo
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO audit.alteracoes (origem, usuario, protocolo, campo, antes, depois)
  SELECT 'usuario', usuario, NEW.protocolo, c.campo, c.antes, c.depois
  FROM (VALUES
    ('analista_hub', OLD.analista_hub, NEW.analista_hub),
    ('estagio_hub', OLD.estagio_hub, NEW.estagio_hub),
    ('obs_hub', OLD.obs_hub, NEW.obs_hub),
    ('analista_central', OLD.analista_central, NEW.analista_central),
    ('estagio_central', OLD.estagio_central, NEW.estagio_central),
    ('obs_central', OLD.obs_central, NEW.obs_central)
  ) AS c (campo, antes, depois)
  WHERE c.antes IS DISTINCT FROM c.depois;
  RETURN NULL;
END $$;
