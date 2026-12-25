import { sql } from "drizzle-orm";
import {
  bigint,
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
  CAMPOS_OBRIGATORIOS,
  COLUNAS_DAS_EQUIPES,
  MODOS_EXECUCAO,
  OPERACOES_DO_CADASTRO,
  ORIGENS_DE_ALTERACAO,
  ORIGENS_DE_QUEBRA,
  RESULTADOS_DO_FUNIL,
  SITUACOES_EXECUCAO,
  TABELAS_DO_CADASTRO,
  TIPOS_DE_AVISO,
} from "./dominio.ts";

export const audit = pgSchema("audit");

export const modoExecucaoEnum = audit.enum("modo_execucao", MODOS_EXECUCAO);
export const situacaoExecucaoEnum = audit.enum("situacao_execucao", SITUACOES_EXECUCAO);
export const resultadoFunilEnum = audit.enum("resultado_funil", RESULTADOS_DO_FUNIL);
export const tipoAvisoEnum = audit.enum("tipo_aviso", TIPOS_DE_AVISO);
export const origemAlteracaoEnum = audit.enum("origem_alteracao", ORIGENS_DE_ALTERACAO);
export const campoObrigatorioEnum = audit.enum("campo_obrigatorio", CAMPOS_OBRIGATORIOS);
export const origemQuebraEnum = audit.enum("origem_quebra", ORIGENS_DE_QUEBRA);
export const tabelaDoCadastroEnum = audit.enum("tabela_do_cadastro", TABELAS_DO_CADASTRO);
export const operacaoDoCadastroEnum = audit.enum("operacao_do_cadastro", OPERACOES_DO_CADASTRO);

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
    /**
     * Anomalia de volume (seção 4, ADR-0007): cada volume vigiado contra as gravações anteriores, com o score. Nula
     * quando a execução foi recusada antes de contar o dia.
     */
    anomalia: jsonb("anomalia").$type<object>(),
    /**
     * Backlog do dia e a previsão (#122, ADR-0010): os protocolos no acompanhamento por região, ao fim da gravação, e
     * a previsão dos próximos dias úteis com o erro medido. Só nas gravações; o painel lê pelas views do `analytics`.
     */
    backlog: jsonb("backlog").$type<object>(),
    /**
     * Quantas vezes a gravação calculou o dia (ADR-0009): uma edição das equipes no meio da execução faz o motor
     * desfazer a tentativa e ler a CRP de novo, na mesma transação. A simulação faz sempre uma.
     */
    tentativas: integer("tentativas").notNull().default(1),
    /**
     * RN-10: quando terminou o refresh do painel que já inclui esta gravação. Nula numa gravação concluída quer dizer
     * painel atrasado: o refresh falhou, ou o processo morreu depois do `COMMIT` e antes dele (#104).
     */
    painelAtualizadoEm: timestamp("painel_atualizado_em", { withTimezone: true }),
    /**
     * Seção 4 (#109, ADR-0007): quem confirmou gravar o dia com volume fora do normal, e por quê. Sem a confirmação, a
     * gravação anômala é recusada; nula em toda execução que não gravou um dia anômalo.
     */
    anomaliaConfirmadaPor: text("anomalia_confirmada_por"),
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
    check("execucoes_tentativas_positivas", sql`${t.tentativas} >= 1`),
    /** Só gravação entra no painel, e a que ainda está pendente não tem data de atualização. */
    check(
      "execucoes_painel_so_de_gravacao",
      sql`${t.painelAtualizadoEm} is null or (${t.modo} = 'gravacao' and ${t.situacao} = 'gravada')`,
    ),
    /** A confirmação só existe numa gravação concluída de um dia anômalo, e diz quem confirmou. */
    check(
      "execucoes_confirmacao_so_de_anomalia",
      sql`${t.anomaliaConfirmadaPor} is null or (${t.modo} = 'gravacao'
        and ${t.situacao} in ('gravada', 'gravada_com_pendencia_painel')
        and (${t.anomalia} ->> 'anomala')::boolean and length(trim(${t.anomaliaConfirmadaPor})) > 0)`,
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

/**
 * RN-08: os protocolos com campo obrigatório em branco em cada execução. O motor aponta e nunca preenche. Fica para
 * sempre, como os avisos. `protocolo` não tem chave estrangeira, como em `audit.avisos`: a trilha não depende da CRP.
 */
export const quebrasRegra = audit.table(
  "quebras_regra",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    execucaoId: uuid("execucao_id")
      .notNull()
      .references(() => execucoes.id),
    protocolo: text("protocolo").notNull(),
    campo: campoObrigatorioEnum("campo").notNull(),
    origem: origemQuebraEnum("origem").notNull(),
    /** A linha do extrato que veio em branco; só na origem `extrato`. */
    linha: integer("linha"),
  },
  (t) => [
    index("quebras_regra_execucao_idx").on(t.execucaoId),
    index("quebras_regra_protocolo_idx").on(t.protocolo),
    check(
      "quebras_regra_linha_do_extrato",
      sql`(${t.origem} = 'extrato') = (${t.linha} is not null)`,
    ),
  ],
);

/**
 * Cada campo alterado de um protocolo, com o valor de antes e o de depois, como texto. O motor grava as suas numa
 * execução; as das equipes entram pelo gatilho `crp.registrar_alteracao_da_equipe`, com quem editou (`orv.usuario`).
 * Só recebe insert: a trilha não se reescreve.
 */
export const alteracoes = audit.table(
  "alteracoes",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    origem: origemAlteracaoEnum("origem").notNull(),
    execucaoId: uuid("execucao_id").references(() => execucoes.id),
    /** Quem editou, quando a origem é `usuario`. */
    usuario: text("usuario"),
    protocolo: text("protocolo").notNull(),
    /** O nome da coluna em `crp.protocolos` (`area`, `data_conclusao`, `estagio_hub`…). */
    campo: text("campo").notNull(),
    antes: text("antes"),
    depois: text("depois"),
    em: timestamp("em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("alteracoes_protocolo_idx").on(t.protocolo, t.em),
    index("alteracoes_execucao_idx").on(t.execucaoId),
    check(
      "alteracoes_quem_alterou",
      sql`(${t.origem} = 'motor' and ${t.execucaoId} is not null and ${t.usuario} is null)
        or (${t.origem} = 'usuario' and ${t.usuario} is not null and ${t.execucaoId} is null)`,
    ),
    check("alteracoes_mudou_algo", sql`${t.antes} is distinct from ${t.depois}`),
    // RN-09: o usuário só altera os campos das equipes.
    check(
      "alteracoes_usuario_so_nos_campos_das_equipes",
      sql`${t.origem} <> 'usuario' or ${t.campo} in (${sql.raw(COLUNAS_DAS_EQUIPES.map((c) => `'${c}'`).join(", "))})`,
    ),
  ],
);

/**
 * RN-13: cada inclusão ou alteração que a gestão da CRP (`orv_cadastro`) faz no cadastro, com a linha antes e depois.
 * Quem grava é o gatilho das tabelas do cadastro, não a aplicação: a mudança não entra sem o registro. A implantação,
 * que cria o cadastro, não passa por aqui.
 */
export const alteracoesCadastro = audit.table(
  "alteracoes_cadastro",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    /** Quem alterou: o `orv.usuario` que a aplicação põe na transação. */
    usuario: text("usuario").notNull(),
    tabela: tabelaDoCadastroEnum("tabela").notNull(),
    /** O `id` da linha na tabela do cadastro. */
    registro: integer("registro").notNull(),
    operacao: operacaoDoCadastroEnum("operacao").notNull(),
    antes: jsonb("antes"),
    depois: jsonb("depois").notNull(),
    em: timestamp("em", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("alteracoes_cadastro_registro_idx").on(t.tabela, t.registro, t.em),
    check(
      "alteracoes_cadastro_antes_so_na_alteracao",
      sql`(${t.operacao} = 'inclusao') = (${t.antes} is null)`,
    ),
  ],
);
