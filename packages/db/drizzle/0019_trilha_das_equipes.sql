ALTER TABLE "audit"."alteracoes" ADD CONSTRAINT "alteracoes_usuario_so_nos_campos_das_equipes" CHECK ("audit"."alteracoes"."origem" <> 'usuario' or "audit"."alteracoes"."campo" in ('analista_hub', 'estagio_hub', 'obs_hub', 'analista_central', 'estagio_central', 'obs_central'));--> statement-breakpoint

-- O acompanhamento (telas.md, #126): os protocolos com destino `acompanhamento`, com o nome do parceiro e a idade
-- em dias corridos até o dia de referência do painel, a mesma conta de `analytics.consolidada`. `security_invoker`:
-- quem lê a view precisa poder ler as tabelas, então ela não abre nada a mais. O orv_readonly não lê a CRP (RN-10).
CREATE VIEW "crp"."v_acompanhamento" WITH (security_invoker = true) AS
SELECT
  p.protocolo,
  p.regiao,
  p.praca,
  p.parceiro_id,
  pc.nome AS parceiro,
  p.area,
  p.status,
  p.fase,
  p.valor,
  p.data_deposito,
  p.data_inicio,
  r.dia - p.data_inicio AS idade_dias,
  p.analista_hub,
  p.estagio_hub,
  p.obs_hub,
  p.analista_central,
  p.estagio_central,
  p.obs_central,
  p.versao,
  p.atualizado_em
FROM "crp"."protocolos" p
JOIN "crp"."parceiros_carteira" pc ON pc.id = p.parceiro_id
CROSS JOIN "analytics"."dia_referencia" r
WHERE p.destino = 'acompanhamento';
--> statement-breakpoint
GRANT SELECT ON "crp"."v_acompanhamento" TO "orv_web", "orv_engine";--> statement-breakpoint

-- RN-09 e ADR-0011: cada campo que a aplicação (`orv_web`, ou um login membro dele) altera num protocolo vai para
-- audit.alteracoes, com o antes, o depois e quem fez (`orv.usuario`: "persona X, IP com hash Y"), na mesma transação.
-- Sem dizer quem fez, a edição é recusada: a mudança não entra sem o registro. O motor e o dono do banco passam
-- direto; o motor grava a própria trilha, com a execução.
--
-- O gatilho roda com a permissão de quem edita, como o do cadastro (RN-13): o orv_web insere na trilha só as colunas
-- de uma alteração de usuário. Sem `execucao_id`, uma linha de origem `motor` cai no CHECK `alteracoes_quem_alterou`,
-- e o CHECK acima prende a origem `usuario` aos campos das equipes.
GRANT INSERT ("origem", "usuario", "protocolo", "campo", "antes", "depois") ON "audit"."alteracoes" TO "orv_web";--> statement-breakpoint
CREATE FUNCTION "crp"."registrar_alteracao_da_equipe"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  da_aplicacao boolean := current_user = 'orv_web' OR (
    pg_has_role(current_user, 'orv_web', 'MEMBER')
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
--> statement-breakpoint
CREATE TRIGGER "protocolos_alteracao_da_equipe"
  AFTER UPDATE OF "analista_hub", "estagio_hub", "obs_hub", "analista_central", "estagio_central", "obs_central"
  ON "crp"."protocolos"
  FOR EACH ROW EXECUTE FUNCTION "crp"."registrar_alteracao_da_equipe"();
