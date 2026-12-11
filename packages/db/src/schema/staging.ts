import {
  date,
  foreignKey,
  integer,
  numeric,
  pgSchema,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { areaEnum, statusEnum } from "./crp.ts";
import { PROBLEMAS } from "./dominio.ts";
import { extratos } from "./raw.ts";

/**
 * O extrato depois do contrato (docs/modelo-de-dados.md, seção 2): cada campo que o motor usa, tipado, com os
 * problemas da linha ao lado. Uma linha com problema não some: o campo ruim fica nulo. Também só os últimos 7 dias.
 */
export const staging = pgSchema("staging");

export const problemaEnum = staging.enum("problema", PROBLEMAS);

export const extratoStaging = staging.table(
  "extrato",
  {
    extratoId: uuid("extrato_id")
      .notNull()
      .references(() => extratos.id, { onDelete: "cascade" }),
    linha: integer("linha").notNull(),
    protocolo: text("protocolo"),
    /** O nome como veio, para os avisos mostrarem o que estava no arquivo. */
    parceiro: text("parceiro"),
    /** RN-01: comparado com `crp.parceiros_carteira.nome_normalizado`. */
    parceiroNormalizado: text("parceiro_normalizado"),
    area: areaEnum("area"),
    status: statusEnum("status"),
    valor: numeric("valor", { precision: 14, scale: 2 }),
    dataDeposito: date("data_deposito"),
    dataEntrada: date("data_entrada"),
  },
  (t) => [primaryKey({ columns: [t.extratoId, t.linha] })],
);

export const problemas = staging.table(
  "problemas",
  {
    extratoId: uuid("extrato_id").notNull(),
    linha: integer("linha").notNull(),
    codigo: problemaEnum("codigo").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.extratoId, t.linha, t.codigo] }),
    foreignKey({
      columns: [t.extratoId, t.linha],
      foreignColumns: [extratoStaging.extratoId, extratoStaging.linha],
    }).onDelete("cascade"),
  ],
);
