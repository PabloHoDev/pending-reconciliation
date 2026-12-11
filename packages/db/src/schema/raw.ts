import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { execucoes } from "./audit.ts";

/**
 * O extrato do dia **como veio** (docs/modelo-de-dados.md, seção 2): tudo texto, sem nenhuma conversão. Fica só
 * nos últimos 7 dias de negócio; a limpeza é a única coisa que o motor apaga.
 */
export const raw = pgSchema("raw");

export const extratos = raw.table(
  "extratos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Cada execução carrega o próprio extrato: simular duas vezes o mesmo dia não mistura as cargas. */
    execucaoId: uuid("execucao_id")
      .notNull()
      .unique()
      .references(() => execucoes.id),
    /** O dia da execução, que a limpeza dos 7 dias usa. O `DATA_EXTRATO` do arquivo fica nas linhas. */
    diaNegocio: date("dia_negocio").notNull(),
    arquivo: text("arquivo").notNull(),
    sha256: text("sha256").notNull(),
    /** O cabeçalho na ordem do arquivo: as colunas de cada linha seguem esta ordem. */
    cabecalho: text("cabecalho").array().notNull(),
    linhas: integer("linhas").notNull(),
    carregadoEm: timestamp("carregado_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("extratos_dia_idx").on(t.diaNegocio),
    check("extratos_sha256_formato", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("extratos_linhas_nao_negativas", sql`${t.linhas} >= 0`),
  ],
);

export const extratoLinhas = raw.table(
  "extrato_linhas",
  {
    extratoId: uuid("extrato_id")
      .notNull()
      .references(() => extratos.id, { onDelete: "cascade" }),
    /** Linha de dados no arquivo, contando de 1 (o cabeçalho não conta). */
    linha: integer("linha").notNull(),
    /** Os campos como vieram, na ordem de `raw.extratos.cabecalho`. */
    campos: text("campos").array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.extratoId, t.linha] })],
);
