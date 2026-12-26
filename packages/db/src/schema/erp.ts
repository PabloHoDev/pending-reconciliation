import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  smallint,
  text,
} from "drizzle-orm/pg-core";
import { AREAS, STATUS } from "./dominio.ts";

/**
 * O "ERP Orvalia", a origem simulada (docs/modelo-de-dados.md, seção 1). Quem escreve aqui é só o gerador
 * (`orv_synth`). O motor nunca lê `erp.*`: ele só conhece o extrato em CSV, como numa integração real.
 *
 * Os tipos de área e status são do próprio ERP, e não os de `crp`: são dois sistemas, e o ERP não depende da CRP.
 */
export const erp = pgSchema("erp");

export const erpAreaEnum = erp.enum("area", AREAS);
export const erpStatusEnum = erp.enum("status", STATUS);
export const DEFEITOS_DO_DIA = ["extrato_filtrado", "extrato_velho"] as const;

/** Uma linha só: em que dia de negócio o mundo está e de qual semente ele saiu. */
export const calendario = erp.table(
  "calendario",
  {
    id: smallint("id").primaryKey().default(1),
    semente: integer("semente").notNull(),
    inicio: date("inicio").notNull(),
    diaNegocioAtual: date("dia_negocio_atual").notNull(),
  },
  (t) => [
    check("calendario_uma_linha", sql`${t.id} = 1`),
    check("calendario_dia_apos_inicio", sql`${t.diaNegocioAtual} >= ${t.inicio}`),
  ],
);

/** Todos os parceiros, com o nome oficial. O extrato traz o nome como foi digitado em cada repasse. */
export const parceirosErp = erp.table("parceiros", {
  codigo: text("codigo").primaryKey(),
  nome: text("nome").notNull().unique(),
});

/** Estado atual de cada repasse no ERP: a fonte do extrato do dia. */
export const repasses = erp.table(
  "repasses",
  {
    protocolo: text("protocolo").primaryKey(),
    parceiro: text("parceiro")
      .notNull()
      .references(() => parceirosErp.codigo),
    nomeDigitado: text("nome_digitado").notNull(),
    area: erpAreaEnum("area").notNull(),
    status: erpStatusEnum("status").notNull(),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataDeposito: date("data_deposito").notNull(),
    dataEntrada: date("data_entrada").notNull(),
    travado: boolean("travado").notNull(),
    /** Semente do ruído do extrato (centro de custo, lote…), para ele ser o mesmo todo dia. */
    sementeRuido: bigint("semente_ruido", { mode: "number" }).notNull(),
    /** RN-05: dia em que um concluído vai reabrir, se foi sorteado para isso. */
    reabreEm: date("reabre_em"),
    diasNoFim: integer("dias_no_fim").notNull().default(0),
  },
  (t) => [
    index("repasses_parceiro_idx").on(t.parceiro),
    check("repasses_valor_positivo", sql`${t.valor} > 0`),
    check("repasses_deposito_antes_da_entrada", sql`${t.dataDeposito} <= ${t.dataEntrada}`),
  ],
);

/** Defeitos do arquivo inteiro, para demonstrar as travas (seção 4 de negocio-orvalia.md). */
export const defeitosProgramados = erp.table(
  "defeitos_programados",
  {
    dia: date("dia").primaryKey(),
    defeito: text("defeito", { enum: DEFEITOS_DO_DIA }).notNull(),
  },
  (t) => [
    check(
      "defeitos_programados_conhecido",
      sql`${t.defeito} in ('extrato_filtrado', 'extrato_velho')`,
    ),
  ],
);

/**
 * O gabarito de cada extrato: o que o motor deveria fazer (RN-01, avisos, defeitos). Fica com o ERP porque é a
 * verdade do gerador; o motor não tem permissão de ler.
 */
export const gabaritos = erp.table("gabaritos", {
  dia: date("dia").primaryKey(),
  arquivo: text("arquivo").notNull(),
  gabarito: jsonb("gabarito").notNull(),
});

/**
 * A caixa de saída do ERP: o último extrato entregue, como foi entregue (#139). No ar, o disco de uma rodada do
 * workflow não chega à seguinte. Daqui o avanço relê o anterior no dia de extrato velho, e o `--exportar` do gerador
 * devolve o arquivo para o motor, que continua lendo só o CSV. Uma linha só, trocada a cada dia.
 */
export const extratoEntregue = erp.table(
  "extrato_entregue",
  {
    id: smallint("id").primaryKey().default(1),
    dia: date("dia").notNull(),
    arquivo: text("arquivo").notNull(),
    csv: text("csv").notNull(),
  },
  (t) => [check("extrato_entregue_uma_linha", sql`${t.id} = 1`)],
);
