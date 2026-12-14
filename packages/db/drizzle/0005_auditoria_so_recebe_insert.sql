-- Auditoria só recebe insert (#73). O motor insere o funil, as linhas do funil e os avisos de cada execução e nunca
-- os altera: sem UPDATE, nem o papel do motor reescreve a trilha de uma execução passada. Só audit.execucoes
-- continua com UPDATE, para a execução ser fechada (situação, contagens, fim).
REVOKE UPDATE ON "audit"."funil", "audit"."funil_linhas", "audit"."avisos" FROM "orv_engine";
