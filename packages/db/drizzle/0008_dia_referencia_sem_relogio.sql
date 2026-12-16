-- #102: o dia de referência não usa mais o relógio real. Antes da primeira gravação, as idades contam até o dia da
-- implantação: o `valido_de` dos períodos que ela abriu, os únicos sem execução em `crp.protocolos_historico`. Sem
-- CRP implantada, o dia fica nulo. `CREATE OR REPLACE` mantém as permissões e a `consolidada`, que depende da view.
CREATE OR REPLACE VIEW "analytics"."dia_referencia" AS
SELECT coalesce(
  (SELECT max(dia_negocio) FROM "audit"."execucoes"
    WHERE modo = 'gravacao' AND situacao IN ('gravada', 'gravada_com_pendencia_painel')),
  (SELECT max(valido_de) FROM "crp"."protocolos_historico" WHERE execucao_id IS NULL)
) AS dia;
