-- Volume de cada gravação com a anomalia (seção 4, ADR-0007), uma linha por dia e métrica, para o gráfico de controle
-- do painel. O motor calcula o score e grava em `audit.execucoes.anomalia`; a view só abre o JSON, para a regra
-- existir num lugar só (`packages/engine/src/anomalias.ts`). Entram só as gravações: simulações e recusas não
-- mudam o histórico que o painel mostra.
CREATE MATERIALIZED VIEW "analytics"."mv_volume_execucoes" AS
SELECT
  e.id AS execucao_id,
  e.dia_negocio,
  m.key AS metrica,
  (m.value ->> 'volume')::integer AS volume,
  (m.value ->> 'porDiaUtil')::numeric(12, 3) AS por_dia_util,
  (m.value ->> 'mediana')::numeric(12, 3) AS mediana,
  (m.value ->> 'mad')::numeric(12, 3) AS mad,
  (m.value ->> 'score')::numeric(12, 3) AS score,
  (m.value ->> 'limiteInferior')::numeric(12, 3) AS limite_inferior,
  (m.value ->> 'limiteSuperior')::numeric(12, 3) AS limite_superior,
  (m.value ->> 'anomalo')::boolean AS anomalo,
  (e.anomalia ->> 'historico')::integer AS historico
FROM "audit"."execucoes" e
CROSS JOIN LATERAL jsonb_each(e.anomalia -> 'metricas') m
WHERE e.modo = 'gravacao' AND e.situacao IN ('gravada', 'gravada_com_pendencia_painel');
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_volume_execucoes_chave" ON "analytics"."mv_volume_execucoes" (dia_negocio, metrica);
--> statement-breakpoint

-- Permissões da view nova, como as da 0007: leitura para os três papéis e o refresh (MAINTAIN) para o motor.
GRANT SELECT ON "analytics"."mv_volume_execucoes" TO "orv_engine", "orv_web", "orv_readonly";
--> statement-breakpoint
GRANT MAINTAIN ON "analytics"."mv_volume_execucoes" TO "orv_engine";
