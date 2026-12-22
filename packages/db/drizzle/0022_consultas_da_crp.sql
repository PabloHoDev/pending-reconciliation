-- As telas de consulta da CRP (telas.md, #131). As três views são `security_invoker`: quem lê precisa poder ler as
-- tabelas, então elas não abrem nada a mais. O orv_readonly não lê a CRP (RN-10), e por isso também não lê as views.
--
-- O dia em que o protocolo chegou ao destino, e a execução que o levou, vêm do período aberto do histórico (SCD2): a
-- mudança de destino sempre abre um período novo. Sem execução, o período é o da implantação.

-- RN-06: o arquivo do ano, com o ano do depósito (a guia da tela).
CREATE VIEW "crp"."v_arquivo" WITH (security_invoker = true) AS
SELECT
  p.protocolo,
  extract(year FROM p.data_deposito)::int AS ano_deposito,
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
  p.data_conclusao,
  p.estagio_hub,
  p.estagio_central,
  h.valido_de AS chegou_em,
  h.execucao_id
FROM "crp"."protocolos" p
JOIN "crp"."parceiros_carteira" pc ON pc.id = p.parceiro_id
LEFT JOIN "crp"."protocolos_historico" h ON h.protocolo = p.protocolo AND h.valido_ate IS NULL
WHERE p.destino = 'arquivo';
--> statement-breakpoint
GRANT SELECT ON "crp"."v_arquivo" TO "orv_web", "orv_engine";--> statement-breakpoint

-- RN-07: os devolvidos (DEVOLVIDO nos dois estágios, já em devoluções, abertos ou concluídos) e os marcados que
-- continuam no acompanhamento: nos dois estágios, à espera da próxima gravação, que os leva para devoluções; ou em um
-- estágio só, que ficam onde estão e só entram na contagem. Para o marcado, `marcado_em` é quando a equipe registrou o
-- último DEVOLVIDO (na trilha).
CREATE VIEW "crp"."v_devolucoes" WITH (security_invoker = true) AS
SELECT
  p.protocolo,
  CASE
    WHEN p.destino = 'devolucao' THEN 'devolvido'
    WHEN p.estagio_hub = 'DEVOLVIDO' AND p.estagio_central = 'DEVOLVIDO' THEN 'marcado_nos_dois'
    WHEN p.estagio_hub = 'DEVOLVIDO' THEN 'marcado_no_hub'
    ELSE 'marcado_na_central'
  END AS situacao,
  p.destino,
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
  p.estagio_hub,
  p.estagio_central,
  CASE WHEN p.destino = 'devolucao' THEN h.valido_de END AS chegou_em,
  CASE WHEN p.destino = 'devolucao' THEN h.execucao_id END AS execucao_id,
  CASE WHEN p.destino = 'acompanhamento' THEN m.em END AS marcado_em
FROM "crp"."protocolos" p
JOIN "crp"."parceiros_carteira" pc ON pc.id = p.parceiro_id
LEFT JOIN "crp"."protocolos_historico" h ON h.protocolo = p.protocolo AND h.valido_ate IS NULL
LEFT JOIN LATERAL (
  SELECT max(a.em) AS em FROM "audit"."alteracoes" a
  WHERE a.protocolo = p.protocolo AND a.campo IN ('estagio_hub', 'estagio_central') AND a.depois = 'DEVOLVIDO'
) m ON true
WHERE p.destino = 'devolucao'
  OR (p.destino = 'acompanhamento' AND 'DEVOLVIDO' IN (p.estagio_hub, p.estagio_central));
--> statement-breakpoint
GRANT SELECT ON "crp"."v_devolucoes" TO "orv_web", "orv_engine";--> statement-breakpoint

-- RN-08: cada campo obrigatório (área ou status) que as gravações apontaram em branco num protocolo, uma linha por
-- protocolo e campo: desde quando (a primeira gravação que apontou, e qual), a última vez, em quantas gravações e de
-- que jeito da última vez (`extrato`: a linha veio em branco e a CRP manteve o valor; `crp`: o campo está em branco na
-- CRP). `em_branco_na_crp` diz se o campo continua vazio agora. As simulações também apontam quebras, mas não contam:
-- a tela é do que a CRP viveu. O detalhe de cada execução fica em audit.quebras_regra (aba Quebras da conferência).
CREATE VIEW "crp"."v_quebras_regra" WITH (security_invoker = true) AS
SELECT
  q.protocolo,
  q.campo::text AS campo,
  p.destino,
  p.regiao,
  p.praca,
  p.parceiro_id,
  pc.nome AS parceiro,
  p.area,
  p.status,
  p.fase,
  p.valor,
  p.data_inicio,
  min(e.dia_negocio) AS desde,
  (array_agg(e.id ORDER BY e.dia_negocio))[1] AS execucao_id,
  max(e.dia_negocio) AS ultima_vez,
  (array_agg(q.origem::text ORDER BY e.dia_negocio DESC))[1] AS origem_ultima,
  count(DISTINCT e.id)::int AS gravacoes,
  CASE q.campo WHEN 'area' THEN p.area IS NULL ELSE p.status IS NULL END AS em_branco_na_crp
FROM "audit"."quebras_regra" q
JOIN "audit"."execucoes" e ON e.id = q.execucao_id
  AND e.modo = 'gravacao' AND e.situacao IN ('gravada', 'gravada_com_pendencia_painel')
JOIN "crp"."protocolos" p ON p.protocolo = q.protocolo
JOIN "crp"."parceiros_carteira" pc ON pc.id = p.parceiro_id
GROUP BY q.protocolo, q.campo, p.protocolo, pc.nome;
--> statement-breakpoint
GRANT SELECT ON "crp"."v_quebras_regra" TO "orv_web", "orv_engine";
