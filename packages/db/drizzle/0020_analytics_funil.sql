-- Funil das gravações (#127), para o painel ler só o `analytics`. É view comum, não materializada: o `audit.funil` de
-- uma execução não muda depois de gravado e tem uma linha por resultado, então não há o que guardar em cache nem o que
-- atualizar no refresh. Entram só as gravações, como nas outras views do painel.
CREATE VIEW "analytics"."funil_gravacoes" AS
SELECT
  e.id AS execucao_id,
  e.dia_negocio,
  f.resultado,
  f.linhas
FROM "audit"."execucoes" e
JOIN "audit"."funil" f ON f.execucao_id = e.id
WHERE e.modo = 'gravacao' AND e.situacao IN ('gravada', 'gravada_com_pendencia_painel');
--> statement-breakpoint

GRANT SELECT ON "analytics"."funil_gravacoes" TO "orv_engine", "orv_web", "orv_readonly";
