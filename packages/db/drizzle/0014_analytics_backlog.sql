-- Backlog e previsão (#122, ADR-0010), para o painel. Como a `mv_volume_execucoes` (0010), as views só abrem o JSON
-- que o motor grava em `audit.execucoes.backlog`: os modelos e o erro medido existem num lugar só
-- (`packages/engine/src/previsao.ts`). Entram só as gravações.

-- Protocolos no acompanhamento por região ao fim de cada dia gravado: a foto que o motor tirou ao gravar.
CREATE MATERIALIZED VIEW "analytics"."mv_backlog_diario" AS
SELECT
  e.dia_negocio,
  a.key AS regiao,
  a.value::integer AS abertos
FROM "audit"."execucoes" e
CROSS JOIN LATERAL jsonb_each_text(e.backlog -> 'abertos') a
WHERE e.modo = 'gravacao' AND e.situacao IN ('gravada', 'gravada_com_pendencia_painel') AND e.backlog IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_backlog_diario_chave" ON "analytics"."mv_backlog_diario" (dia_negocio, regiao);
--> statement-breakpoint

-- A previsão da última gravação: por região e para o total (`regiao` = 'TOTAL'), os próximos dias úteis com o erro
-- absoluto médio que o modelo teve naquele horizonte, medido na própria série.
CREATE MATERIALIZED VIEW "analytics"."mv_previsao_backlog" AS
WITH ultima AS (
  SELECT dia_negocio, backlog
  FROM "audit"."execucoes"
  WHERE modo = 'gravacao' AND situacao IN ('gravada', 'gravada_com_pendencia_painel') AND backlog IS NOT NULL
  ORDER BY dia_negocio DESC
  LIMIT 1
)
SELECT
  u.dia_negocio AS dia_referencia,
  p ->> 'regiao' AS regiao,
  (p ->> 'horizonte')::integer AS horizonte,
  (p ->> 'dia')::date AS dia_previsto,
  (p ->> 'previsto')::numeric(12, 1) AS previsto,
  (p ->> 'erroMedio')::numeric(12, 1) AS erro_medio,
  u.backlog ->> 'modelo' AS modelo
FROM ultima u
CROSS JOIN LATERAL jsonb_array_elements(u.backlog -> 'pontos') p;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_previsao_backlog_chave" ON "analytics"."mv_previsao_backlog" (regiao, horizonte);
--> statement-breakpoint

-- Permissões das views novas, como as da 0007: leitura para os três papéis e o refresh (MAINTAIN) para o motor.
GRANT SELECT ON "analytics"."mv_backlog_diario", "analytics"."mv_previsao_backlog" TO "orv_engine", "orv_web", "orv_readonly";
--> statement-breakpoint
GRANT MAINTAIN ON "analytics"."mv_backlog_diario", "analytics"."mv_previsao_backlog" TO "orv_engine";
