import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  MODOS_EXECUCAO,
  RESULTADOS_DO_FUNIL,
  SITUACOES_EXECUCAO,
  TIPOS_DE_AVISO,
} from "./dominio.ts";

export const audit = pgSchema("audit");

export const modoExecucaoEnum = audit.enum("modo_execucao", MODOS_EXECUCAO);
export const situacaoExecucaoEnum = audit.enum("situacao_execucao", SITUACOES_EXECUCAO);
export const resultadoFunilEnum = audit.enum("resultado_funil", RESULTADOS_DO_FUNIL);
export const tipoAvisoEnum = audit.enum("tipo_aviso", TIPOS_DE_AVISO);

export const execucoes = audit.table(
  "execucoes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    diaNegocio: date("dia_negocio").notNull(),
    modo: modoExecucaoEnum("modo").notNull(),
    situacao: situacaoExecucaoEnum("situacao").notNull().default("em_andamento"),
    codigoSaida: integer("codigo_saida"),
    iniciadaEm: timestamp("iniciada_em", { withTimezone: true }).notNull().defaultNow(),
    terminadaEm: timestamp("terminada_em", { withTimezone: true }),
    extratoSha256: text("extrato_sha256"),
    linhasExtrato: integer("linhas_extrato"),
    versaoMotor: text("versao_motor").notNull(),
    versaoRegras: text("versao_regras").notNull(),
    contagens: jsonb("contagens").$type<Record<string, number>>().notNull().default({}),
    temposMs: jsonb("tempos_ms").$type<Record<string, number>>().notNull().default({}),
    mensagem: text("mensagem"),
  },
  (t) => [
    index("execucoes_dia_idx").on(t.diaNegocio),
    /** Idempotência: no máximo uma gravação concluída por dia de negócio. */
    uniqueIndex("execucoes_uma_gravacao_por_dia")
      .on(t.diaNegocio)
      .where(
        sql`${t.modo} = 'gravacao' and ${t.situacao} in ('gravada', 'gravada_com_pendencia_painel')`,
      ),
    check(
      "execucoes_sha256_formato",
      sql`${t.extratoSha256} is null or ${t.extratoSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "execucoes_termino_apos_inicio",
      sql`${t.terminadaEm} is null or ${t.terminadaEm} >= ${t.iniciadaEm}`,
    ),
  ],
);

/** RN-01: quantas linhas de cada execução terminaram em cada resultado do funil. Fica para sempre. */
export const funil = audit.table(
  "funil",
  {
    execucaoId: uuid("execucao_id")
      .notNull()
      .references(() => execucoes.id),
    resultado: resultadoFunilEnum("resultado").notNull(),
    linhas: integer("linhas").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.execucaoId, t.resultado] }),
    check("funil_linhas_nao_negativas", sql`${t.linhas} >= 0`),
  ],
);

/**
 * RN-01: o resultado de cada linha do extrato, inclusive `novo`. Fica só nos últimos 7 dias de negócio, como o
 * `raw` e o `staging`; o resumo de sempre é `audit.funil`.
 */
export const funilLinhas = audit.table(
  "funil_linhas",
  {
    execucaoId: uuid("execucao_id")
      .notNull()
      .references(() => execucoes.id),
    linha: integer("linha").notNull(),
    protocolo: text("protocolo"),
    resultado: resultadoFunilEnum("resultado").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.execucaoId, t.linha] }),
    index("funil_linhas_protocolo_idx").on(t.protocolo),
  ],
);

/**
 * Os avisos de cada execução, um por linha do extrato e tipo. Ficam para sempre, como `audit.funil`: são poucos por
 * dia, e a linha aponta para o `raw` só enquanto ele está na janela de 7 dias.
 */
export const avisos = audit.table(
  "avisos",
  {
    execucaoId: uuid("execucao_id")
      .notNull()
      .references(() => execucoes.id),
    linha: integer("linha").notNull(),
    tipo: tipoAvisoEnum("tipo").notNull(),
    protocolo: text("protocolo"),
    /** O que o aviso precisa mostrar: no parceiro parecido, o nome como veio, o da carteira e a similaridade. */
    detalhe: jsonb("detalhe").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    primaryKey({ columns: [t.execucaoId, t.linha, t.tipo] }),
    index("avisos_tipo_idx").on(t.tipo),
  ],
);
