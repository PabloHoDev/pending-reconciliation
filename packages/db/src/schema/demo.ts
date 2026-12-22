import { sql } from "drizzle-orm";
import {
  check,
  date,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { execucoes } from "./audit.ts";
import { ACOES_LIMITADAS, DEFEITOS_DA_SIMULACAO } from "./dominio.ts";

/**
 * O que existe só porque a aplicação é um demo público (ADR-0004), fora do domínio da CRP: o limite de taxa por IP
 * e o cache das simulações. Nada daqui é regra de negócio, e tudo pode ser apagado sem perda.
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

export const defeitoDaSimulacaoEnum = demo.enum("defeito_da_simulacao", DEFEITOS_DA_SIMULACAO);

/**
 * ADR-0004, item 2, e ADR-0013: o cache das simulações que a aplicação roda. A mesma simulação (dia, defeito e
 * assinatura) devolve a execução que já rodou, sem gastar o motor nem a cota do visitante. A assinatura muda com
 * qualquer edição de protocolo ou do cadastro e com a versão das regras: o que entra nela está em
 * `assinaturaDaSimulacao` (apps/web).
 *
 * `protocolos` guarda, por protocolo, o que a simulação faria na CRP (que ela não grava): o estado antes e depois,
 * nas mesmas colunas da conferência de uma gravação, para as abas da execução mostrarem a lista.
 */
export const simulacoes = demo.table(
  "simulacoes",
  {
    execucaoId: uuid("execucao_id")
      .primaryKey()
      .references(() => execucoes.id, { onDelete: "cascade" }),
    dia: date("dia", { mode: "string" }).notNull(),
    defeito: defeitoDaSimulacaoEnum("defeito").notNull(),
    assinatura: text("assinatura").notNull(),
    protocolos: jsonb("protocolos")
      .notNull()
      .default(sql`'[]'::jsonb`),
    criadaEm: timestamp("criada_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("simulacoes_mesma_simulacao").on(t.dia, t.defeito, t.assinatura)],
);
