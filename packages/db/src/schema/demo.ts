import { sql } from "drizzle-orm";
import { check, integer, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { ACOES_LIMITADAS } from "./dominio.ts";

/**
 * O que existe só porque a aplicação é um demo público (ADR-0004), fora do domínio da CRP: o limite de taxa por IP
 * e, depois, o cache das simulações. Nada daqui é regra de negócio, e tudo pode ser apagado sem perda.
 */
export const demo = pgSchema("demo");

export const acaoLimitadaEnum = demo.enum("acao_limitada", ACOES_LIMITADAS);

/**
 * ADR-0004, item 1: quantas vezes cada IP fez cada ação em cada janela fixa de tempo. A contagem sobe com um
 * `INSERT … ON CONFLICT DO UPDATE` só, atômico entre instâncias do servidor.
 *
 * A chave é o HMAC-SHA256 do IP, em hexadecimal: o `CHECK` recusa qualquer outra forma, então um IP bruto não entra
 * aqui nem por engano.
 */
export const limites = demo.table(
  "limites",
  {
    acao: acaoLimitadaEnum("acao").notNull(),
    chave: text("chave").notNull(),
    /** Início da janela fixa (múltiplo da duração da janela, desde a época Unix). */
    janelaInicio: timestamp("janela_inicio", { withTimezone: true }).notNull(),
    contagem: integer("contagem").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.acao, t.chave, t.janelaInicio] }),
    check("limites_chave_e_hmac", sql`${t.chave} ~ '^[0-9a-f]{64}$'`),
    check("limites_contagem_positiva", sql`${t.contagem} > 0`),
  ],
);
