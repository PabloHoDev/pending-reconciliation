-- Etapa 5 (#8): a camada que o painel lê (RN-10). Fica fora do `schemaFilter` do Drizzle: é SQL escrito à mão,
-- porque views materializadas com percentis e janelas não cabem no construtor de esquema.
CREATE SCHEMA "analytics";
--> statement-breakpoint

-- O dia de referência é o último dia de negócio gravado: a idade de um protocolo aberto não muda entre uma gravação
-- e outra, e o painel mostra o mesmo número a qualquer hora do dia. Sem gravação nenhuma (logo depois da
-- implantação), vale o dia de hoje.
CREATE VIEW "analytics"."dia_referencia" AS
SELECT coalesce(
  (SELECT max(dia_negocio) FROM "audit"."execucoes"
    WHERE modo = 'gravacao' AND situacao IN ('gravada', 'gravada_com_pendencia_painel')),
  current_date
) AS dia;
--> statement-breakpoint

-- A visão única (RN-10): todos os protocolos, um por linha, com o destino em que estão. Não traz os campos das
-- equipes (analistas, estágios e observações): o painel não precisa deles, e quem lê `analytics` não lê a CRP.
-- `idade_dias` conta dias corridos de `data_inicio` até a conclusão ou, sem ela, até o dia de referência.
CREATE VIEW "analytics"."consolidada" AS
SELECT
  p.protocolo,
  p.destino,
  p.base,
  p.regiao,
  p.praca,
  p.parceiro_id,
  p.area,
  p.status,
  p.fase,
  p.valor,
  p.data_deposito,
  p.data_inicio,
  p.data_conclusao,
  coalesce(p.data_conclusao, r.dia) - p.data_inicio AS idade_dias
FROM "crp"."protocolos" p
CROSS JOIN "analytics"."dia_referencia" r;
--> statement-breakpoint

-- Idade dos protocolos em acompanhamento por região e fase: quantos, quanto somam, a mediana e o p90 da idade e as
-- faixas que a gestão acompanha.
CREATE MATERIALIZED VIEW "analytics"."mv_aging" AS
SELECT
  c.regiao,
  c.fase,
  count(*)::integer AS protocolos,
  sum(c.valor)::numeric(16, 2) AS valor,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY c.idade_dias)::numeric(10, 1) AS idade_p50,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY c.idade_dias)::numeric(10, 1) AS idade_p90,
  (count(*) FILTER (WHERE c.idade_dias <= 30))::integer AS ate_30,
  (count(*) FILTER (WHERE c.idade_dias BETWEEN 31 AND 60))::integer AS de_31_a_60,
  (count(*) FILTER (WHERE c.idade_dias BETWEEN 61 AND 90))::integer AS de_61_a_90,
  (count(*) FILTER (WHERE c.idade_dias > 90))::integer AS acima_de_90
FROM "analytics"."consolidada" c
WHERE c.destino = 'acompanhamento'
GROUP BY c.regiao, c.fase;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_aging_chave" ON "analytics"."mv_aging" (regiao, fase);
--> statement-breakpoint

-- Entradas e conclusões por semana (segunda a domingo) e região, nas semanas em que o motor gravou algum dia.
-- `conclusoes_por_entrada` acima de 1 quer dizer que a região concluiu mais do que recebeu: o acompanhamento
-- encolheu. Um protocolo reaberto perde a data de conclusão (RN-05) e sai da contagem da semana em que tinha
-- concluído.
CREATE MATERIALIZED VIEW "analytics"."mv_throughput_semanal" AS
WITH semanas AS (
  SELECT DISTINCT date_trunc('week', dia_negocio)::date AS semana
  FROM "audit"."execucoes"
  WHERE modo = 'gravacao' AND situacao IN ('gravada', 'gravada_com_pendencia_painel')
),
entradas AS (
  SELECT date_trunc('week', data_inicio)::date AS semana, regiao, count(*)::integer AS n
  FROM "crp"."protocolos" GROUP BY 1, 2
),
conclusoes AS (
  SELECT date_trunc('week', data_conclusao)::date AS semana, regiao, count(*)::integer AS n
  FROM "crp"."protocolos" WHERE data_conclusao IS NOT NULL GROUP BY 1, 2
)
SELECT
  s.semana,
  r.codigo AS regiao,
  coalesce(e.n, 0) AS entradas,
  coalesce(c.n, 0) AS conclusoes,
  coalesce(e.n, 0) - coalesce(c.n, 0) AS saldo,
  round(coalesce(c.n, 0)::numeric / nullif(e.n, 0), 3) AS conclusoes_por_entrada
FROM semanas s
CROSS JOIN "crp"."regioes" r
LEFT JOIN entradas e ON e.semana = s.semana AND e.regiao = r.codigo
LEFT JOIN conclusoes c ON c.semana = s.semana AND c.regiao = r.codigo;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_throughput_semanal_chave" ON "analytics"."mv_throughput_semanal" (semana, regiao);
--> statement-breakpoint

-- Quanto tempo um protocolo fica em cada fase, a partir do histórico (SCD2). Períodos seguidos na mesma fase
-- (mudou a área ou o destino, mas não a fase) viram uma passagem só. Entram só as passagens que começaram numa
-- execução e já terminaram: a implantação não sabe quando a fase começou, e uma passagem aberta ainda não tem
-- duração. Concluído não entra, porque é onde o protocolo fica.
CREATE MATERIALIZED VIEW "analytics"."mv_lead_time_fase" AS
WITH periodos AS (
  SELECT
    h.id, h.protocolo, h.fase, h.valido_de, h.valido_ate, h.execucao_id,
    CASE WHEN lag(h.fase) OVER w IS DISTINCT FROM h.fase THEN 1 ELSE 0 END AS mudou
  FROM "crp"."protocolos_historico" h
  WINDOW w AS (PARTITION BY h.protocolo ORDER BY h.valido_de, h.id)
),
ilhas AS (
  SELECT *, sum(mudou) OVER (PARTITION BY protocolo ORDER BY valido_de, id ROWS UNBOUNDED PRECEDING) AS passagem
  FROM periodos
),
passagens AS (
  SELECT
    protocolo,
    fase,
    min(valido_de) AS de,
    max(valido_ate) AS ate,
    bool_and(valido_ate IS NOT NULL) AS terminou,
    (array_agg(execucao_id ORDER BY valido_de))[1] IS NOT NULL AS comecou_numa_execucao
  FROM ilhas
  GROUP BY protocolo, fase, passagem
)
SELECT
  fase,
  count(*)::integer AS passagens,
  round(avg(ate - de), 1) AS dias_media,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY ate - de)::numeric(10, 1) AS dias_p50,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY ate - de)::numeric(10, 1) AS dias_p90
FROM passagens
WHERE terminou AND comecou_numa_execucao AND fase <> 'CONCLUIDO'
GROUP BY fase;
--> statement-breakpoint
CREATE UNIQUE INDEX "mv_lead_time_fase_chave" ON "analytics"."mv_lead_time_fase" (fase);
--> statement-breakpoint

-- Permissões (sem ALTER DEFAULT PRIVILEGES): a aplicação e a leitura ad hoc só leem; o motor lê e dá o refresh
-- (MAINTAIN, Postgres 17 ou mais novo), sem ser dono das views.
GRANT USAGE ON SCHEMA "analytics" TO "orv_engine", "orv_web", "orv_readonly";
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "analytics" TO "orv_engine", "orv_web", "orv_readonly";
--> statement-breakpoint
GRANT MAINTAIN ON "analytics"."mv_aging", "analytics"."mv_throughput_semanal", "analytics"."mv_lead_time_fase"
  TO "orv_engine";
