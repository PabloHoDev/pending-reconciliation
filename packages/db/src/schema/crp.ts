import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  uniqueIndex,
  uuid,
  pgSchema,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { execucoes } from "./audit.ts";
import { AREAS, BASES, DESTINOS, EQUIPES, ESTAGIOS, FASES, STATUS } from "./dominio.ts";

/** `'A', 'B'`: a lista de um `IN` num `CHECK`, tirada das constantes do domínio (aspas simples dobradas). */
const listaSql = (valores: readonly string[]) =>
  sql.raw(valores.map((v) => `'${v.replaceAll("'", "''")}'`).join(", "));

export const crp = pgSchema("crp");

export const areaEnum = crp.enum("area", AREAS);
export const statusEnum = crp.enum("status", STATUS);
export const faseEnum = crp.enum("fase", FASES);
export const destinoEnum = crp.enum("destino", DESTINOS);
export const baseEnum = crp.enum("base", BASES);
export const equipeEnum = crp.enum("tipo_equipe", EQUIPES);

export const regioes = crp.table("regioes", {
  codigo: text("codigo").primaryKey(),
  nome: text("nome").notNull().unique(),
});

export const filiais = crp.table(
  "filiais",
  {
    codigo: text("codigo").primaryKey(),
    regiao: text("regiao")
      .notNull()
      .references(() => regioes.codigo),
    cidade: text("cidade").notNull(),
  },
  (t) => [index("filiais_regiao_idx").on(t.regiao)],
);

export const membrosEquipe = crp.table(
  "equipe",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    nome: text("nome").notNull(),
    equipe: equipeEnum("equipe").notNull(),
    /** Só analistas de hub têm região. */
    regiao: text("regiao").references(() => regioes.codigo),
    ativo: boolean("ativo").notNull().default(true),
  },
  (t) => [check("equipe_regiao_do_hub", sql`(${t.equipe} = 'hub') = (${t.regiao} is not null)`)],
);

export const parceirosCarteira = crp.table("parceiros_carteira", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  nome: text("nome").notNull(),
  /** RN-01: caixa, acento e espaços normalizados. */
  nomeNormalizado: text("nome_normalizado").notNull().unique(),
  regiao: text("regiao")
    .notNull()
    .references(() => regioes.codigo),
  cidadeHub: text("cidade_hub").notNull(),
  analistaHubId: integer("analista_hub_id")
    .notNull()
    .references(() => membrosEquipe.id),
  analistaCentralId: integer("analista_central_id")
    .notNull()
    .references(() => membrosEquipe.id),
  /**
   * RN-13: o parceiro que sai da carteira continua aqui (os protocolos dele apontam para ele), com `ativo` falso. Ele
   * deixa de gerar protocolo novo, e os que já estão na CRP seguem sendo atualizados.
   */
  ativo: boolean("ativo").notNull().default(true),
});

/**
 * RN-11: parceiros de fora da carteira que a CRP já conhece. O nome deles não gera aviso de parecido, por mais
 * parecido que seja com um da carteira. A implantação traz os que as planilhas já conheciam.
 */
export const parceirosFora = crp.table("parceiros_fora", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  nome: text("nome").notNull(),
  /** RN-01: a mesma normalização da carteira (`normalizarNome`). */
  nomeNormalizado: text("nome_normalizado").notNull().unique(),
});

/**
 * RN-13: as grafias que a gestão da CRP reconheceu, na revisão de um aviso de parecido (RN-11), como de um parceiro
 * da carteira. A grafia passa a bater com o parceiro no funil (RN-01, item 1), e a linha dela nasce com o cadastro
 * dele. Vale enquanto o parceiro estiver ativo. Um nome é de um lugar só do cadastro: o banco recusa o alias com o
 * nome de um parceiro da carteira ou de fora, e o contrário (migration `0023`).
 */
export const parceiroAliases = crp.table(
  "parceiro_aliases",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    parceiroId: integer("parceiro_id")
      .notNull()
      .references(() => parceirosCarteira.id),
    /** A grafia como veio no extrato. */
    nome: text("nome").notNull(),
    /** RN-01: a mesma normalização da carteira (`normalizarNome`). */
    nomeNormalizado: text("nome_normalizado").notNull().unique(),
  },
  (t) => [index("parceiro_aliases_parceiro_idx").on(t.parceiroId)],
);

/**
 * RN-04: a fase é coluna gerada pelo banco. A mesma regra existe em
 * `@orvalia/engine` (derivarFase) e um teste garante que as duas concordam.
 */
const FASE_SQL = sql`case
  when area = 'AUDITORIA' then 'EM_AUDITORIA'::crp.fase
  when area = 'TRIAGEM_FINANCEIRA' and status in ('ABERTO', 'RECUSADO') then 'TRIAGEM_FINANCEIRA'::crp.fase
  when area in ('CONFERENCIA_PAGAMENTOS', 'CONTAS_A_PAGAR', 'CONFERENCIA_FISCAL')
    and status in ('ABERTO', 'ENCERRADO', 'CONTESTADO') then 'CONCLUIDO'::crp.fase
  when area in ('RELACIONAMENTO_PARCEIRO', 'APOIO_RELACIONAMENTO')
    and status in ('ENCERRADO', 'CONTESTADO') then 'CONCLUIDO'::crp.fase
  else 'EM_TRATATIVA'::crp.fase
end`;

/** ADR-0003: um protocolo, um destino. Acompanhamento, arquivo e devoluções são filtros por `destino`. */
export const protocolos = crp.table(
  "protocolos",
  {
    protocolo: text("protocolo").primaryKey(),
    destino: destinoEnum("destino").notNull().default("acompanhamento"),
    base: baseEnum("base").notNull(),
    regiao: text("regiao")
      .notNull()
      .references(() => regioes.codigo),
    praca: text("praca").notNull(),
    parceiroId: integer("parceiro_id")
      .notNull()
      .references(() => parceirosCarteira.id),
    /** RN-08: área ou status em branco é quebra de regra, apontada e nunca preenchida pelo motor. */
    area: areaEnum("area"),
    status: statusEnum("status"),
    fase: faseEnum("fase").notNull().generatedAlwaysAs(FASE_SQL),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataDeposito: date("data_deposito").notNull(),
    dataEntrada: date("data_entrada"),
    dataInicio: date("data_inicio").notNull(),
    /** RN-05: gravada como valor no dia da conclusão. */
    dataConclusao: date("data_conclusao"),
    codigoRastreioAntigo: text("codigo_rastreio_antigo"),
    // RN-09: campos das equipes, os únicos que a aplicação pode alterar.
    analistaHub: text("analista_hub"),
    estagioHub: text("estagio_hub"),
    obsHub: text("obs_hub"),
    analistaCentral: text("analista_central"),
    estagioCentral: text("estagio_central"),
    obsCentral: text("obs_central"),
    /** Controle otimista de concorrência entre o motor e as equipes. */
    versao: bigint("versao", { mode: "number" }).notNull().default(1),
    criadoEm: timestamp("criado_em", { withTimezone: true }).notNull().defaultNow(),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("protocolos_destino_regiao_idx").on(t.destino, t.regiao),
    index("protocolos_parceiro_idx").on(t.parceiroId),
    check(
      "protocolos_arquivo_tem_conclusao",
      sql`${t.destino} <> 'arquivo' or ${t.dataConclusao} is not null`,
    ),
    check(
      "protocolos_base_coerente_com_deposito",
      sql`(${t.base} = '2026' and extract(year from ${t.dataDeposito}) = 2026)
        or (${t.base} = '2024_2025' and extract(year from ${t.dataDeposito}) between 2024 and 2025)`,
    ),
    check("protocolos_valor_positivo", sql`${t.valor} > 0`),
    // RN-12: o estágio de cada equipe vem do catálogo, mesmo com um bug na aplicação.
    check(
      "protocolos_estagio_hub_do_catalogo",
      sql`${t.estagioHub} is null or ${t.estagioHub} in (${listaSql(ESTAGIOS.hub)})`,
    ),
    check(
      "protocolos_estagio_central_do_catalogo",
      sql`${t.estagioCentral} is null or ${t.estagioCentral} in (${listaSql(ESTAGIOS.central)})`,
    ),
    check(
      "protocolos_conclusao_apos_inicio",
      sql`${t.dataConclusao} is null or ${t.dataConclusao} >= ${t.dataInicio}`,
    ),
  ],
);

/**
 * SCD tipo 2 de área, status, fase e destino: cada linha é um período do protocolo, de `valido_de` (incluído) até
 * `valido_ate` (excluído), e o período aberto tem `valido_ate` nulo. É a base do lead time por fase (Etapa 5). O
 * período aberto de cada protocolo é igual ao estado dele em `crp.protocolos`. A implantação abre o primeiro período
 * sem execução; depois, cada execução gravada fecha o período de quem mudou e abre outro.
 */
export const protocolosHistorico = crp.table(
  "protocolos_historico",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    protocolo: text("protocolo")
      .notNull()
      .references(() => protocolos.protocolo),
    area: areaEnum("area"),
    status: statusEnum("status"),
    /** RN-04: a mesma coluna gerada de `crp.protocolos`. */
    fase: faseEnum("fase").notNull().generatedAlwaysAs(FASE_SQL),
    destino: destinoEnum("destino").notNull(),
    validoDe: date("valido_de").notNull(),
    validoAte: date("valido_ate"),
    /** A execução que abriu o período; nula no período aberto pela implantação. */
    execucaoId: uuid("execucao_id").references(() => execucoes.id),
  },
  (t) => [
    uniqueIndex("protocolos_historico_um_periodo_aberto")
      .on(t.protocolo)
      .where(sql`${t.validoAte} is null`),
    index("protocolos_historico_protocolo_idx").on(t.protocolo, t.validoDe),
    check(
      "protocolos_historico_periodo_valido",
      sql`${t.validoAte} is null or ${t.validoAte} > ${t.validoDe}`,
    ),
  ],
);

/**
 * O acompanhamento (telas.md, `/acompanhamento`): os protocolos com destino `acompanhamento`, com o nome do parceiro
 * e a idade em dias corridos de `data_inicio` até o dia de referência do painel (`analytics.dia_referencia`), a
 * mesma conta do `analytics.consolidada`. SQL escrito à mão na migration `0019`, com `security_invoker`: a view não
 * dá a ninguém mais do que as tabelas dão. `existing()` diz ao drizzle-kit que ela não é gerada daqui.
 */
export const vAcompanhamento = crp
  .view("v_acompanhamento", {
    protocolo: text("protocolo").notNull(),
    regiao: text("regiao").notNull(),
    praca: text("praca").notNull(),
    parceiroId: integer("parceiro_id").notNull(),
    parceiro: text("parceiro").notNull(),
    area: areaEnum("area"),
    status: statusEnum("status"),
    fase: faseEnum("fase").notNull(),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataDeposito: date("data_deposito").notNull(),
    dataInicio: date("data_inicio").notNull(),
    idadeDias: integer("idade_dias"),
    analistaHub: text("analista_hub"),
    estagioHub: text("estagio_hub"),
    obsHub: text("obs_hub"),
    analistaCentral: text("analista_central"),
    estagioCentral: text("estagio_central"),
    obsCentral: text("obs_central"),
    versao: bigint("versao", { mode: "number" }).notNull(),
    atualizadoEm: timestamp("atualizado_em", { withTimezone: true }).notNull(),
  })
  .existing();

/**
 * RN-06: o arquivo do ano (telas.md, `/arquivo`), com o ano do depósito e o dia e a execução que trouxeram o protocolo
 * (o período aberto do histórico; sem execução, a implantação). SQL escrito à mão na migration `0022`, com
 * `security_invoker`.
 */
export const vArquivo = crp
  .view("v_arquivo", {
    protocolo: text("protocolo").notNull(),
    anoDeposito: integer("ano_deposito").notNull(),
    regiao: text("regiao").notNull(),
    praca: text("praca").notNull(),
    parceiroId: integer("parceiro_id").notNull(),
    parceiro: text("parceiro").notNull(),
    area: areaEnum("area"),
    status: statusEnum("status"),
    fase: faseEnum("fase").notNull(),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataDeposito: date("data_deposito").notNull(),
    dataInicio: date("data_inicio").notNull(),
    dataConclusao: date("data_conclusao"),
    estagioHub: text("estagio_hub"),
    estagioCentral: text("estagio_central"),
    chegouEm: date("chegou_em"),
    execucaoId: uuid("execucao_id"),
  })
  .existing();

/**
 * RN-07: os devolvidos e os marcados `DEVOLVIDO` que continuam no acompanhamento, nos dois estágios (vão na próxima
 * gravação) ou em um só (ficam onde estão). Migration `0022`, com `security_invoker`.
 */
export const vDevolucoes = crp
  .view("v_devolucoes", {
    protocolo: text("protocolo").notNull(),
    situacao: text("situacao").notNull(),
    destino: destinoEnum("destino").notNull(),
    regiao: text("regiao").notNull(),
    praca: text("praca").notNull(),
    parceiroId: integer("parceiro_id").notNull(),
    parceiro: text("parceiro").notNull(),
    area: areaEnum("area"),
    status: statusEnum("status"),
    fase: faseEnum("fase").notNull(),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataDeposito: date("data_deposito").notNull(),
    dataInicio: date("data_inicio").notNull(),
    estagioHub: text("estagio_hub"),
    estagioCentral: text("estagio_central"),
    chegouEm: date("chegou_em"),
    execucaoId: uuid("execucao_id"),
    marcadoEm: timestamp("marcado_em", { withTimezone: true }),
  })
  .existing();

/**
 * RN-08: cada área ou status que as gravações apontaram em branco num protocolo, uma linha por protocolo e campo:
 * desde quando (a primeira gravação que apontou, e qual), a última vez, em quantas gravações, de que jeito da última
 * vez e se o campo continua em branco na CRP. Migration `0022`, com `security_invoker`.
 */
export const vQuebrasRegra = crp
  .view("v_quebras_regra", {
    protocolo: text("protocolo").notNull(),
    campo: text("campo").notNull(),
    destino: destinoEnum("destino").notNull(),
    regiao: text("regiao").notNull(),
    praca: text("praca").notNull(),
    parceiroId: integer("parceiro_id").notNull(),
    parceiro: text("parceiro").notNull(),
    area: areaEnum("area"),
    status: statusEnum("status"),
    fase: faseEnum("fase").notNull(),
    valor: numeric("valor", { precision: 14, scale: 2 }).notNull(),
    dataInicio: date("data_inicio").notNull(),
    desde: date("desde").notNull(),
    execucaoId: uuid("execucao_id").notNull(),
    ultimaVez: date("ultima_vez").notNull(),
    origemUltima: text("origem_ultima").notNull(),
    gravacoes: integer("gravacoes").notNull(),
    emBrancoNaCrp: boolean("em_branco_na_crp").notNull(),
  })
  .existing();
