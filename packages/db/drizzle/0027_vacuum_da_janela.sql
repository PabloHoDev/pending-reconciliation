-- #96: a limpeza do fim de cada execução apaga as linhas de fora da janela de 7 dias, mas o espaço só volta para
-- reúso com VACUUM, e o PGlite não tem autovacuum. Depois da gravação, o motor roda VACUUM nas tabelas da janela, e
-- MAINTAIN (Postgres 17) é o que deixa o orv_engine fazer isso sem ser dono delas, como no refresh do painel (0007).
GRANT MAINTAIN ON "raw"."extratos", "raw"."extrato_linhas", "staging"."extrato", "staging"."problemas",
  "audit"."funil_linhas" TO "orv_engine";
