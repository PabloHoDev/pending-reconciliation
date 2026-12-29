import { createHash } from "node:crypto";
import { schema } from "@orvalia/db";
import type { BancoDaCrp } from "@orvalia/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  atualizarEstados,
  type CampoDoEstado,
  type EstadoDoProtocolo,
  type Mudanca,
  type ResultadoDosEstados,
} from "./estados.ts";
import {
  ExtratoInvalido,
  lerRegistros,
  tiparExtrato,
  type ExtratoLido,
  type LinhaTipada,
} from "./extrato.ts";
import {
  avaliarVolume,
  PARAMETROS_ANOMALIA,
  volumesMarcados,
  type AvaliacaoDeVolume,
} from "./anomalias.ts";
import { preverBacklogDoDia, type PrevisaoDeBacklog } from "./previsao.ts";
import type { LeituraCsv } from "./csv.ts";
import { mensagemDoErro } from "./erros.ts";
import { aplicarFunil, RESULTADOS_DO_FUNIL, type Funil } from "./funil.ts";
import { centavosParaNumeric, nascer, type CadastroDoParceiro } from "./nascimento.ts";
import { VERSAO_REGRAS } from "./versao.ts";
import pacote from "../package.json" with { type: "json" };

type Banco = BancoDaCrp;
type Transacao = Parameters<Parameters<Banco["transaction"]>[0]>[0];

/** O papel com que o motor grava: escreve em raw, staging, crp e audit, e só apaga a janela de 7 dias. */
export const PAPEL_DO_MOTOR = "orv_engine";

/**
 * Chave da trava consultiva da gravação (ADR-0008): todo processo que grava um dia na CRP a pega antes de ler o último
 * dia gravado. É fixa e só do motor; outro uso de `pg_advisory_*` no banco escolhe outra chave.
 */
export const CHAVE_DA_TRAVA_DE_GRAVACAO = 20_260_103;

/**
 * Seção 4 e ADR-0008: uma gravação por vez. Espera a que estiver em andamento terminar; a trava se solta sozinha no
 * `COMMIT` ou no `ROLLBACK`. Sem ela, duas gravações de dias diferentes que começam juntas passam as duas pela
 * leitura do último dia gravado (READ COMMITTED), e o dia anterior pode terminar por último e desfazer o seguinte.
 */
export async function travarGravacao(tx: Transacao): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${CHAVE_DA_TRAVA_DE_GRAVACAO})`);
}

/**
 * ADR-0009: quantas vezes a gravação calcula o dia quando uma equipe edita um protocolo no meio da execução. Cada
 * tentativa lê a CRP de novo; depois da última, a execução termina com erro e nada é gravado.
 */
export const MAXIMO_DE_TENTATIVAS = 3;

/** Seção 4: menos linhas que isso indica um extrato filtrado. */
export const MINIMO_DE_LINHAS = 20_000;

/** A única base que recebe protocolos novos (RN-02), a `2026` de `BASES`. */
export const ANO_DA_BASE = 2026;

/** Quantos dias de negócio ficam em raw, staging e audit.funil_linhas. */
export const DIAS_NA_JANELA = 7;

/**
 * O código de saída de cada situação, que a linha de comando devolve ao agendador. `gravada_com_pendencia_painel`
 * (RN-10) tem o seu: o dia está gravado, mas o orquestrador precisa saber que o painel ficou para trás.
 */
export const CODIGOS_DE_SAIDA = {
  simulada: 0,
  gravada: 0,
  erro: 1,
  recusada: 2,
  gravada_com_pendencia_painel: 3,
  /**
   * Seção 4 (#109): recusada porque o volume saiu do normal. Tem código próprio porque o agendamento não para por
   * ela: avisa o operador, que grava o dia com a confirmação ou deixa o dia seguinte trazer o movimento (ADR-0007).
   */
  recusada_por_anomalia: 4,
} as const;

/** As views materializadas do painel, na ordem do refresh (RN-10). */
export const VIEWS_DO_PAINEL = [
  "analytics.mv_aging",
  "analytics.mv_throughput_semanal",
  "analytics.mv_lead_time_fase",
  "analytics.mv_volume_execucoes",
  "analytics.mv_backlog_diario",
  "analytics.mv_previsao_backlog",
] as const;

/** Seção 4: simulação por padrão; gravar na CRP exige o modo de gravação, que só o operador usa. */
export type ModoDaExecucao = "simulacao" | "gravacao";

// Importado, e não lido do disco: a aplicação web empacota a execução (#129), e o pacote não fica ao lado do código.
const VERSAO_MOTOR = pacote.version;

/** Linhas por `INSERT`, longe do limite de 65 mil parâmetros do Postgres. */
const LOTE = 4000;

export interface EntradaDaExecucao {
  /** O dia de negócio da execução (`AAAA-MM-DD`): o extrato tem que ser dele. */
  dia: string;
  /** O nome do arquivo, só para registro. */
  arquivo: string;
  texto: string;
  /** Para testes com extratos pequenos; o padrão é o da seção 4. */
  minimoDeLinhas?: number;
  /**
   * Só para testes: roda logo antes e logo depois de a tentativa ler a CRP, dentro da transação, para simular uma
   * edição das equipes que outra conexão confirmou nesse momento (o PGlite tem uma conexão só, ADR-0009).
   */
  aoLerCrp?: (tx: Transacao, momento: "antes" | "depois", tentativa: number) => Promise<void>;
  /**
   * Seção 4 (#109): quem confirma gravar o dia mesmo com o volume fora do normal, e por quê. Sem ela, a gravação de
   * um dia anômalo é recusada (código 4); num dia normal, não é registrada. A simulação não a usa.
   */
  confirmacaoDeAnomalia?: string;
}

export interface ResultadoDaExecucao {
  execucaoId: string;
  modo: ModoDaExecucao;
  situacao: "simulada" | "gravada" | "recusada" | "gravada_com_pendencia_painel";
  /** Por que a execução foi recusada, ou por que o painel não foi atualizado. */
  mensagem: string | null;
  /** O funil do dia; `null` quando a execução foi recusada antes dele. */
  funil: Funil | null;
  /** O que o dia faria com os protocolos da CRP (RN-03 a RN-08); `null` quando a execução foi recusada antes. */
  estados: ResultadoDosEstados | null;
  contagens: Record<string, number>;
  /** Seção 4: o volume do dia contra as gravações anteriores (ADR-0007); `null` quando foi recusada antes de contar. */
  anomalia: AvaliacaoDeVolume | null;
  /** O backlog do dia e a previsão (#122, ADR-0010); só nas gravações. */
  backlog: PrevisaoDeBacklog | null;
  temposMs: Record<string, number>;
  /** Quantas vezes o dia foi calculado (ADR-0009); 1 quando ninguém editou a CRP no meio da execução. */
  tentativas: number;
  /** O código que a linha de comando devolve ao agendador (`CODIGOS_DE_SAIDA`). */
  codigoSaida: number;
}

async function emLotes<T>(linhas: readonly T[], inserir: (lote: T[]) => Promise<unknown>) {
  for (let i = 0; i < linhas.length; i += LOTE) await inserir(linhas.slice(i, i + LOTE));
}

/** Linhas por comando na carga em massa: um parâmetro só, então o limite é de memória, não de parâmetros. */
const LOTE_EM_MASSA = 20_000;

/**
 * Carga em massa (#61): o lote vai como **um** parâmetro JSON e o próprio banco o desmonta em linhas
 * (`jsonb_to_recordset`). Com o `INSERT … VALUES` de muitas linhas, montar e conferir dezenas de milhares de
 * parâmetros custava mais que gravar. Vale para o PGlite e para o Postgres do ar, sem `COPY`.
 *
 * `colunas` diz o nome e o tipo de cada coluna, na ordem; as chaves de cada linha são os mesmos nomes. Tabela,
 * nomes e tipos vêm do código do motor, nunca do extrato: só os valores passam pelo parâmetro.
 */
async function inserirEmMassa(
  tx: Transacao,
  tabela: string,
  colunas: readonly (readonly [nome: string, tipo: string])[],
  linhas: readonly Record<string, unknown>[],
): Promise<void> {
  const nomes = sql.raw(colunas.map(([nome]) => nome).join(", "));
  const definicao = sql.raw(colunas.map(([nome, tipo]) => `${nome} ${tipo}`).join(", "));
  for (let i = 0; i < linhas.length; i += LOTE_EM_MASSA) {
    const lote = JSON.stringify(linhas.slice(i, i + LOTE_EM_MASSA));
    await tx.execute(
      sql`insert into ${sql.raw(tabela)} (${nomes}) select ${nomes} from jsonb_to_recordset(${lote}::jsonb) as x(${definicao})`,
    );
  }
}

function cronometro() {
  const tempos: Record<string, number> = {};
  let marca = performance.now();
  return {
    tempos,
    etapa(nome: string) {
      const agora = performance.now();
      tempos[nome] = Math.round(agora - marca);
      marca = agora;
    },
  };
}

/**
 * Roda o motor em modo **simulação** (seção 4): carrega o extrato em `raw`, aplica o contrato (`staging`) e o funil
 * da RN-01 (`audit.funil`) e calcula o que o dia faria com os protocolos da CRP (RN-03 a RN-08), sem mexer na CRP.
 * Tudo o que a execução grava entra numa transação, como `orv_engine`. Uma execução recusada pelas travas também é
 * gravada, com o motivo; um erro inesperado desfaz tudo e fica registrado na própria execução, e o erro segue para
 * quem chamou.
 */
export function simular(
  db: Banco,
  entrada: EntradaDaExecucao,
  opcoes: OpcoesDaSimulacao = {},
): Promise<ResultadoDaExecucao> {
  return rodar(db, entrada, "simulacao", opcoes.papel ?? PAPEL_DO_MOTOR);
}

export interface OpcoesDaSimulacao {
  /**
   * O papel com que a simulação roda. O padrão é o do motor; a aplicação web usa o `orv_simulacao` (ADR-0013), que
   * tem o que a simulação precisa e não escreve na CRP. A gravação roda sempre como o motor.
   */
  papel?: string;
}

/**
 * Roda o motor em modo **gravação**: o mesmo da simulação e, na mesma transação, grava na CRP os protocolos novos
 * (RN-01) e as mudanças de estado e destino (RN-03 a RN-07), com o histórico (SCD2) e a trilha de alterações. Antes
 * do `COMMIT`, confere no banco que o resultado é o calculado (ADR-0003). Só existe uma gravação por dia de negócio,
 * e não se grava um dia anterior a outro já gravado.
 */
export function gravar(db: Banco, entrada: EntradaDaExecucao): Promise<ResultadoDaExecucao> {
  return rodar(db, entrada, "gravacao", PAPEL_DO_MOTOR);
}

async function rodar(
  db: Banco,
  entrada: EntradaDaExecucao,
  modo: ModoDaExecucao,
  papel: string,
): Promise<ResultadoDaExecucao> {
  if (!/^orv_[a-z]+$/.test(papel)) throw new Error(`Papel inválido para a execução: ${papel}`);
  const { execucoes } = schema;
  const [execucao] = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${papel}`));
    return tx
      .insert(execucoes)
      .values({
        diaNegocio: entrada.dia,
        modo,
        versaoMotor: VERSAO_MOTOR,
        versaoRegras: VERSAO_REGRAS,
      })
      .returning({ id: execucoes.id });
  });
  if (!execucao) throw new Error("O banco não devolveu a execução criada");

  let resultado: ResultadoDaExecucao;
  let tentativa = 0;
  try {
    resultado = await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${papel}`));
      // A trava fica com a transação de fora: entre uma tentativa e outra, nenhuma gravação entra (ADR-0008).
      if (modo === "gravacao") await travarGravacao(tx);
      // ADR-0009: cada tentativa num savepoint. Um conflito de versão desfaz só a tentativa, e a seguinte lê a CRP de
      // novo (READ COMMITTED), já com a edição que a equipe confirmou.
      for (;;) {
        tentativa++;
        try {
          return await tx.transaction((sp) => executar(sp, execucao.id, entrada, modo, tentativa));
        } catch (e) {
          if (!(e instanceof ConflitoDeVersao) || tentativa >= MAXIMO_DE_TENTATIVAS) throw e;
        }
      }
    });
  } catch (e) {
    const mensagem =
      e instanceof ConflitoDeVersao ? `${e.message} (${tentativa} tentativas)` : mensagemDoErro(e);
    // Com o mesmo papel: o login da aplicação não altera audit.execucoes fora dele (ADR-0013).
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${papel}`));
      await tx
        .update(execucoes)
        .set({
          situacao: "erro",
          codigoSaida: CODIGOS_DE_SAIDA.erro,
          terminadaEm: new Date(),
          mensagem,
          tentativas: tentativa,
        })
        .where(eq(execucoes.id, execucao.id));
    });
    throw e;
  }
  return resultado.situacao === "gravada" ? depoisDeGravar(db, resultado) : resultado;
}

/**
 * Atualiza as views materializadas do painel (RN-10), numa transação própria, como `orv_engine` (que tem `MAINTAIN`
 * nelas, sem ser dono). `CONCURRENTLY` deixa o painel lendo a versão anterior enquanto a nova é calculada. Cada
 * refresh recalcula tudo: rodar de novo depois de uma falha põe o painel em dia.
 *
 * Na mesma transação, marca `painel_atualizado_em` nas gravações que o refresh passou a incluir e as devolve (#104).
 * Elas são lidas **antes** do refresh: uma gravação confirmada no meio dele pode ter ficado fora de alguma view, e
 * continua em aberto para o refresh dela. A que estava com pendência volta a `gravada`; o `codigo_saida` 3 e a
 * mensagem da falha ficam, porque contam o que aconteceu.
 */
export async function atualizarPainel(db: Banco): Promise<GravacaoNoPainel[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
    const { rows } = await tx.execute<{ id: string; dia: string; pendente: boolean }>(sql`
      select id::text as id, dia_negocio::text as dia, situacao = 'gravada_com_pendencia_painel' as pendente
      from audit.execucoes
      where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
        and painel_atualizado_em is null
      order by dia_negocio`);
    for (const view of VIEWS_DO_PAINEL) {
      await tx.execute(sql.raw(`refresh materialized view concurrently ${view}`));
    }
    if (rows.length > 0) {
      const { execucoes } = schema;
      await tx
        .update(execucoes)
        .set({
          situacao: "gravada",
          painelAtualizadoEm: sql`clock_timestamp()`,
          mensagem: sql`case when ${execucoes.situacao} = 'gravada_com_pendencia_painel'
            then concat_ws(' ', rtrim(${execucoes.mensagem}, '.') || '.', ${PENDENCIA_RESOLVIDA}::text) else ${execucoes.mensagem} end`,
        })
        .where(
          inArray(
            execucoes.id,
            rows.map((r) => r.id),
          ),
        );
    }
    return rows.map((r) => ({ execucaoId: r.id, dia: r.dia, pendente: r.pendente }));
  });
}

/** O que a mensagem da execução ganha quando um refresh posterior fecha a pendência; a hora fica na coluna. */
const PENDENCIA_RESOLVIDA = "Pendência resolvida: um refresh posterior atualizou o painel.";

/** Uma gravação que o painel passou a incluir. */
export interface GravacaoNoPainel {
  execucaoId: string;
  dia: string;
  /** Se ela estava como `gravada_com_pendencia_painel`; senão, só faltava o refresh. */
  pendente: boolean;
}

/**
 * As tabelas que a limpeza da janela esvazia a cada execução (#96): o extrato bruto, o tipado, os problemas de
 * qualidade e o resultado de cada linha do funil. Mudou a limpeza, mude a lista e o `GRANT MAINTAIN` da migration.
 */
export const TABELAS_DA_JANELA = [
  "raw.extratos",
  "raw.extrato_linhas",
  "staging.extrato",
  "staging.problemas",
  "audit.funil_linhas",
] as const;

/**
 * #96: `VACUUM` nas tabelas da janela, para o espaço das linhas que a limpeza apagou ser reaproveitado no dia
 * seguinte. Sem isso o PGlite, que não tem autovacuum, cresce ~25 MB por dia gravado; o `VACUUM` simples não devolve
 * o arquivo ao sistema, mas o tamanho para de crescer com a janela cheia. Não roda dentro de transação, então usa o
 * papel do login, que no agendamento herda o `orv_engine` (com `MAINTAIN` nas tabelas, migration `0027`).
 */
export async function devolverEspacoDaJanela(db: Banco): Promise<void> {
  // Sem permissão, o VACUUM só avisa e pula a tabela: sem conferir antes, o espaço deixaria de voltar em silêncio.
  const { rows } = await db.execute<{ tabela: string }>(sql`
    select t as tabela from unnest(${`{${TABELAS_DA_JANELA.join(",")}}`}::text[]) t
    where not has_table_privilege(current_user, t, 'MAINTAIN')`);
  if (rows.length > 0) {
    throw new Error(
      `O papel da conexão não tem MAINTAIN em ${rows.map((r) => r.tabela).join(", ")}: o VACUUM pularia essas tabelas`,
    );
  }
  for (const tabela of TABELAS_DA_JANELA) {
    await db.execute(sql.raw(`vacuum (analyze) ${tabela}`));
  }
}

/**
 * RN-10: o painel é atualizado **depois** do `COMMIT` da gravação. Se o refresh falhar, o dia continua gravado e a
 * execução termina como `gravada_com_pendencia_painel`, com o motivo; a próxima gravação, ou o `npm run painel`,
 * atualiza tudo de novo e fecha a pendência.
 */
async function depoisDeGravar(
  db: Banco,
  gravado: ResultadoDaExecucao,
): Promise<ResultadoDaExecucao> {
  const { execucoes } = schema;
  const inicio = performance.now();
  let falha: string | null = null;
  try {
    await atualizarPainel(db);
  } catch (e) {
    falha = mensagemDoErro(e);
  }
  const painel = Math.round(performance.now() - inicio);
  // #96: o espaço que a limpeza da janela liberou volta para reúso. Uma falha aqui não muda a situação do dia: fica
  // na mensagem, e a gravação seguinte tenta de novo.
  const inicioDoVacuum = performance.now();
  let falhaDoVacuum: string | null = null;
  try {
    await devolverEspacoDaJanela(db);
  } catch (e) {
    falhaDoVacuum = mensagemDoErro(e);
  }
  const temposMs = {
    ...gravado.temposMs,
    painel,
    vacuum: Math.round(performance.now() - inicioDoVacuum),
  };
  const mensagem =
    [
      gravado.mensagem,
      falha === null ? null : `O dia está gravado, mas o painel não foi atualizado: ${falha}`,
      falhaDoVacuum === null ? null : `O espaço da janela não foi devolvido: ${falhaDoVacuum}`,
    ]
      .filter((m) => m !== null)
      .join(" ") || null;
  const resultado: ResultadoDaExecucao =
    falha === null
      ? { ...gravado, temposMs, mensagem }
      : {
          ...gravado,
          situacao: "gravada_com_pendencia_painel",
          mensagem,
          temposMs,
          codigoSaida: CODIGOS_DE_SAIDA.gravada_com_pendencia_painel,
        };
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
    await tx
      .update(execucoes)
      .set({
        situacao: resultado.situacao,
        codigoSaida: CODIGOS_DE_SAIDA[resultado.situacao],
        terminadaEm: new Date(),
        temposMs,
        mensagem: resultado.mensagem,
        // Outro refresh pode ter marcado esta gravação enquanto o dela falhava: com a pendência, volta a nula.
        ...(falha === null ? {} : { painelAtualizadoEm: null }),
      })
      .where(eq(execucoes.id, resultado.execucaoId));
  });
  return resultado;
}

async function executar(
  tx: Transacao,
  execucaoId: string,
  entrada: EntradaDaExecucao,
  modo: ModoDaExecucao,
  tentativa: number,
): Promise<ResultadoDaExecucao> {
  const { execucoes, extratos, funil, avisos } = schema;
  const relogio = cronometro();
  const sha256 = createHash("sha256").update(entrada.texto).digest("hex");
  const contagens: Record<string, number> = {};
  let anomalia: AvaliacaoDeVolume | null = null;
  let backlog: PrevisaoDeBacklog | null = null;

  const terminar = async (
    situacao: ResultadoDaExecucao["situacao"],
    mensagem: string | null,
    resultadoDoFunil: Funil | null,
    estados: ResultadoDosEstados | null = null,
    extras: { codigoSaida?: number; anomaliaConfirmadaPor?: string | undefined } = {},
  ): Promise<ResultadoDaExecucao> => {
    const codigoSaida = extras.codigoSaida ?? CODIGOS_DE_SAIDA[situacao];
    await limparJanela(tx, execucaoId, entrada.dia);
    await limparLimitesDoDemo(tx);
    relogio.etapa("limpeza");
    await tx
      .update(execucoes)
      .set({
        situacao,
        codigoSaida,
        terminadaEm: new Date(),
        extratoSha256: sha256,
        linhasExtrato: contagens["linhas"] ?? null,
        contagens,
        anomalia,
        backlog,
        temposMs: relogio.tempos,
        mensagem,
        tentativas: tentativa,
        anomaliaConfirmadaPor: extras.anomaliaConfirmadaPor ?? null,
      })
      .where(eq(execucoes.id, execucaoId));
    return {
      execucaoId,
      modo,
      situacao,
      mensagem,
      funil: resultadoDoFunil,
      estados,
      contagens,
      anomalia,
      backlog,
      temposMs: relogio.tempos,
      tentativas: tentativa,
      codigoSaida,
    };
  };
  const recusar = (mensagem: string) => terminar("recusada", mensagem, null);

  // Seção 4: uma gravação por dia de negócio, e nunca um dia anterior ao último gravado (desfaria as atualizações).
  if (modo === "gravacao") {
    const gravadas = await tx.execute<{ dia: string }>(sql`
      select dia_negocio::text as dia from audit.execucoes
      where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
        and dia_negocio >= ${entrada.dia}
      order by dia_negocio desc limit 1`);
    const ultima = gravadas.rows[0]?.dia;
    if (ultima === entrada.dia) {
      return recusar(`O dia ${entrada.dia} já foi gravado: rodar de novo não muda nada`);
    }
    if (ultima !== undefined) {
      return recusar(
        `O dia ${ultima} já foi gravado: gravar ${entrada.dia} depois dele desfaria as atualizações`,
      );
    }
  }

  // raw: o CSV como veio. Um arquivo que nem é CSV não chega ao raw.
  let leitura: LeituraCsv;
  try {
    leitura = lerRegistros(entrada.texto);
  } catch (e) {
    if (e instanceof ExtratoInvalido) return recusar(e.message);
    throw e;
  }
  const { registros } = leitura;
  const [cabecalho = [], ...dados] = registros;
  contagens["linhas"] = dados.length;
  // Linha em branco não é registro: fica de fora do raw e só aparece aqui, como aviso da execução.
  if (leitura.emBranco > 0) contagens["linhas_em_branco"] = leitura.emBranco;
  relogio.etapa("leitura");
  const [extrato] = await tx
    .insert(extratos)
    .values({
      execucaoId,
      diaNegocio: entrada.dia,
      arquivo: entrada.arquivo,
      sha256,
      cabecalho,
      linhas: dados.length,
    })
    .returning({ id: extratos.id });
  if (!extrato) throw new Error("O banco não devolveu o extrato criado");
  await inserirEmMassa(
    tx,
    "raw.extrato_linhas",
    [
      ["extrato_id", "uuid"],
      ["linha", "integer"],
      ["campos", "text[]"],
    ],
    dados.map((campos, i) => ({
      extrato_id: extrato.id,
      linha: i + 1,
      campos,
    })),
  );
  relogio.etapa("raw");

  // Contrato e travas da seção 4: o arquivo tem que ser lido inteiro, ser do dia e não estar filtrado.
  let lido: ExtratoLido;
  try {
    lido = tiparExtrato(registros, leitura.linhas);
  } catch (e) {
    if (e instanceof ExtratoInvalido) return recusar(e.message);
    throw e;
  }
  relogio.etapa("contrato");
  if (lido.dataExtrato !== entrada.dia) {
    return recusar(
      `O extrato é do dia ${lido.dataExtrato}, não de ${entrada.dia}: extrato velho ou de outro dia`,
    );
  }
  const minimo = entrada.minimoDeLinhas ?? MINIMO_DE_LINHAS;
  if (lido.linhas.length < minimo) {
    return recusar(
      `O extrato tem ${lido.linhas.length} linhas, abaixo do mínimo de ${minimo}: parece filtrado`,
    );
  }

  // RN-13: o parceiro que saiu da carteira (`ativo` falso) não gera protocolo novo; os dele seguem sendo atualizados.
  const carteira = await tx
    .select({ nome: schema.parceirosCarteira.nomeNormalizado })
    .from(schema.parceirosCarteira)
    .where(eq(schema.parceirosCarteira.ativo, true));
  if (carteira.length === 0) {
    return recusar("A CRP não tem carteira: rode `npm run implantar` antes do motor");
  }
  const { protocolos } = schema;
  await entrada.aoLerCrp?.(tx, "antes", tentativa);
  const naCrp = await tx
    .select({
      protocolo: protocolos.protocolo,
      destino: protocolos.destino,
      base: protocolos.base,
      area: protocolos.area,
      status: protocolos.status,
      dataConclusao: protocolos.dataConclusao,
      estagioHub: protocolos.estagioHub,
      estagioCentral: protocolos.estagioCentral,
      versao: protocolos.versao,
    })
    .from(protocolos)
    .orderBy(protocolos.protocolo);
  await entrada.aoLerCrp?.(tx, "depois", tentativa);
  const foraConhecidos = await tx
    .select({ nome: schema.parceirosFora.nomeNormalizado })
    .from(schema.parceirosFora);
  // RN-13: o alias vale enquanto o parceiro dele está na carteira.
  const aliases = await tx
    .select({ nome: schema.parceiroAliases.nomeNormalizado })
    .from(schema.parceiroAliases)
    .innerJoin(
      schema.parceirosCarteira,
      eq(schema.parceirosCarteira.id, schema.parceiroAliases.parceiroId),
    )
    .where(eq(schema.parceirosCarteira.ativo, true));

  // staging: os campos tipados e os problemas de cada linha.
  await inserirEmMassa(
    tx,
    "staging.extrato",
    [
      ["extrato_id", "uuid"],
      ["linha", "integer"],
      ["protocolo", "text"],
      ["parceiro", "text"],
      ["parceiro_normalizado", "text"],
      ["area", "crp.area"],
      ["status", "crp.status"],
      ["valor", "numeric(14, 2)"],
      ["data_deposito", "date"],
      ["data_entrada", "date"],
    ],
    lido.linhas.map((l) => ({
      extrato_id: extrato.id,
      linha: l.linha,
      protocolo: l.protocolo,
      parceiro: l.parceiro,
      parceiro_normalizado: l.parceiroNormalizado,
      area: l.area,
      status: l.status,
      valor: l.valorCentavos === null ? null : centavosParaNumeric(l.valorCentavos),
      data_deposito: l.dataDeposito,
      data_entrada: l.dataEntrada,
    })),
  );
  await inserirEmMassa(
    tx,
    "staging.problemas",
    [
      ["extrato_id", "uuid"],
      ["linha", "integer"],
      ["codigo", "staging.problema"],
    ],
    lido.linhas.flatMap((l) =>
      l.problemas.map((codigo) => ({ extrato_id: extrato.id, linha: l.linha, codigo })),
    ),
  );
  contagens["linhas_com_problema"] = lido.linhas.filter((l) => l.problemas.length > 0).length;
  relogio.etapa("staging");

  // Funil da RN-01: a contagem de todos os resultados (zeros inclusive) e o resultado de cada linha.
  const resultado = aplicarFunil(lido.linhas, {
    carteira: new Set(carteira.map((c) => c.nome)),
    aliases: new Set(aliases.map((a) => a.nome)),
    anoDaBase: ANO_DA_BASE,
    conhecidos: new Set(naCrp.map((p) => p.protocolo)),
    foraConhecidos: new Set(foraConhecidos.map((p) => p.nome)),
  });
  relogio.etapa("funil");
  await tx
    .insert(funil)
    .values(
      RESULTADOS_DO_FUNIL.map((r) => ({ execucaoId, resultado: r, linhas: resultado.contagem[r] })),
    );
  await inserirEmMassa(
    tx,
    "audit.funil_linhas",
    [
      ["execucao_id", "uuid"],
      ["linha", "integer"],
      ["protocolo", "text"],
      ["resultado", "audit.resultado_funil"],
    ],
    resultado.linhas.map((l) => ({ execucao_id: execucaoId, ...l })),
  );
  // Os avisos da execução: o parceiro parecido (RN-11) e o depósito em ano sem base (RN-01, item 4).
  await emLotes(
    [
      ...resultado.avisos.parceiroParecido.map((a) => ({
        execucaoId,
        linha: a.linha,
        tipo: "parceiro_parecido" as const,
        protocolo: a.protocolo,
        detalhe: { parceiro: a.parceiro, parecidoCom: a.parecidoCom, similaridade: a.similaridade },
      })),
      ...resultado.linhas
        .filter((l) => l.resultado === "ano_sem_base")
        .map((l) => ({
          execucaoId,
          linha: l.linha,
          tipo: "ano_sem_base" as const,
          protocolo: l.protocolo,
        })),
    ],
    (lote) => tx.insert(avisos).values(lote),
  );
  contagens["novos"] = resultado.novos.length;
  contagens["avisos_ano_sem_base"] = resultado.avisos.anoSemBase.length;
  contagens["avisos_parceiro_parecido"] = resultado.avisos.parceiroParecido.length;
  relogio.etapa("gravacao");

  // Estados e destinos dos que a CRP já tem. Os novos de hoje nascem na triagem ou no relacionamento, abertos ou
  // recusados (RN-01), e não têm o que atualizar no dia em que nascem.
  const estados = atualizarEstados(naCrp, lido.linhas, entrada.dia);
  await emLotes(
    [
      ...estados.avisos.reaberto.map((a) => ({
        execucaoId,
        linha: a.linha,
        tipo: "reaberto" as const,
        protocolo: a.protocolo,
        detalhe: { destino: a.destino, dataConclusao: a.dataConclusao },
      })),
      // O aviso fica na primeira linha; todas vão no detalhe.
      ...estados.avisos.repetido.map((a) => ({
        execucaoId,
        linha: a.linha,
        tipo: "repetido" as const,
        protocolo: a.protocolo,
        detalhe: { linhas: a.linhas },
      })),
    ],
    (lote) => tx.insert(avisos).values(lote),
  );
  await emLotes(
    estados.quebras.map((q) => ({ execucaoId, ...q })),
    (lote) => tx.insert(schema.quebrasRegra).values(lote),
  );
  for (const [chave, n] of Object.entries(estados.contagem)) {
    contagens[`estados_${chave.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`)}`] = n;
  }
  contagens["avisos_reaberto"] = estados.avisos.reaberto.length;
  contagens["avisos_repetido"] = estados.avisos.repetido.length;
  relogio.etapa("estados");

  // Seção 4: o volume do dia contra o das gravações anteriores, sem limite fixo (ADR-0007). Vale também para a
  // simulação de um dia novo, que mostra o resultado antes de alguém gravar. A simulação de um dia que já tem
  // gravação, nele ou depois (a tela Simular repete o último dia gravado), mede só o que sobrou para fazer, e não o
  // movimento do dia: não há volume a avaliar, e a anomalia fica nula (#242).
  const jaGravado =
    modo === "simulacao" &&
    (
      await tx.execute<{ existe: boolean }>(sql`
        select exists (select 1 from audit.execucoes
          where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
            and dia_negocio >= ${entrada.dia}) as existe`)
    ).rows[0]?.existe === true;
  if (!jaGravado) {
    const anteriores = await tx.execute<{ dia: string; contagens: Record<string, number> }>(sql`
      select dia_negocio::text as dia, contagens from audit.execucoes
      where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
        and dia_negocio < ${entrada.dia}
      order by dia_negocio desc limit ${PARAMETROS_ANOMALIA.janela + 1}`);
    // #248: a última recusa pelo volume (código 4) depois da última gravação. O pico que ela avaliou continua no
    // extrato até alguém gravar, e o dia de hoje o desconta, para a recusa não passar de um dia para o outro.
    const recusa = await tx.execute<{
      dia: string;
      contagens: Record<string, number>;
      anomalia: AvaliacaoDeVolume;
    }>(sql`
      select dia_negocio::text as dia, contagens, anomalia from audit.execucoes
      where modo = 'gravacao' and codigo_saida = ${CODIGOS_DE_SAIDA.recusada_por_anomalia}
        and dia_negocio < ${entrada.dia}
        and dia_negocio > coalesce((select max(dia_negocio) from audit.execucoes
          where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')), '-infinity'::date)
      order by dia_negocio desc, iniciada_em desc limit 1`);
    const ultimaRecusa = recusa.rows[0];
    anomalia = avaliarVolume(
      [...anteriores.rows].reverse(),
      { dia: entrada.dia, contagens },
      ultimaRecusa && volumesMarcados(ultimaRecusa, ultimaRecusa.anomalia),
    );
  }
  relogio.etapa("anomalia");

  if (modo === "simulacao") return terminar("simulada", null, resultado, estados);
  // A gravação de um dia já gravado parou nas travas, lá em cima: aqui o volume sempre foi avaliado.
  const volume = anomalia;
  if (volume === null) throw new Error("A gravação chegou sem a avaliação do volume");

  // Seção 4 (#109): o dia com volume fora do normal só é gravado com a confirmação de alguém. Sem ela, nada vai para a
  // CRP; o funil e os estados ficam na execução, para a conferência mostrar o que o dia faria.
  const confirmacao = entrada.confirmacaoDeAnomalia?.trim() || undefined;
  if (volume.anomala && confirmacao === undefined) {
    return terminar(
      "recusada",
      `Volume fora do normal (${descreverAnomalia(volume)}): o dia só é gravado com a confirmação` +
        " (`--confirmar-anomalia`). Nada foi gravado.",
      resultado,
      estados,
      { codigoSaida: CODIGOS_DE_SAIDA.recusada_por_anomalia },
    );
  }
  const anomaliaConfirmadaPor = volume.anomala ? confirmacao : undefined;

  const versoes = new Map(naCrp.map((p) => [p.protocolo, p.versao]));
  await gravarNaCrp(tx, execucaoId, entrada.dia, resultado.novos, estados.mudancas, versoes);
  contagens["gravados_novos"] = resultado.novos.length;
  contagens["gravadas_mudancas"] = estados.mudancas.length;
  relogio.etapa("crp");
  await conferir(tx, execucaoId, resultado.novos.length, estados.mudancas);
  relogio.etapa("conferencia");
  backlog = await preverBacklog(tx, entrada.dia);
  relogio.etapa("previsao");
  return terminar(
    "gravada",
    anomaliaConfirmadaPor === undefined
      ? null
      : `Volume fora do normal (${descreverAnomalia(volume)}), gravado com a confirmação de: ${anomaliaConfirmadaPor}`,
    resultado,
    estados,
    { anomaliaConfirmadaPor },
  );
}

/** Os volumes fora da faixa normal, em uma frase: "novos: 1.234 por dia útil, faixa de 300 a 700". */
export function descreverAnomalia(anomalia: AvaliacaoDeVolume): string {
  const numero = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return Object.entries(anomalia.metricas)
    .filter(([, v]) => v.anomalo)
    .map(([metrica, v]) => {
      const faixa =
        v.limiteInferior === null || v.limiteSuperior === null
          ? ""
          : `, faixa normal de ${numero(Math.max(0, v.limiteInferior))} a ${numero(v.limiteSuperior)}`;
      return `${metrica}: ${numero(v.porDiaUtil)} por dia útil${faixa}`;
    })
    .join("; ");
}

/**
 * O backlog ao fim da gravação (protocolos no acompanhamento por região, já com o dia aplicado) e a previsão dos
 * próximos dias úteis, sobre a série das gravações anteriores (#122, ADR-0010).
 */
async function preverBacklog(tx: Transacao, dia: string): Promise<PrevisaoDeBacklog> {
  const hoje = await tx.execute<{ regiao: string; abertos: number }>(sql`
    select r.codigo as regiao, count(p.protocolo)::int as abertos
    from crp.regioes r
    left join crp.protocolos p on p.regiao = r.codigo and p.destino = 'acompanhamento'
    group by r.codigo`);
  const anteriores = await tx.execute<{ dia: string; abertos: Record<string, number> }>(sql`
    select dia_negocio::text as dia, backlog -> 'abertos' as abertos from audit.execucoes
    where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
      and dia_negocio < ${dia} and backlog is not null
    order by dia_negocio`);
  return preverBacklogDoDia(anteriores.rows, {
    dia,
    abertos: Object.fromEntries(hoje.rows.map((r) => [r.regiao, r.abertos])),
  });
}

/** O motor não grava sobre a alteração de outro: alguém mudou o protocolo depois que a execução o leu. */
export class ConflitoDeVersao extends Error {
  constructor(protocolo: string) {
    super(`O protocolo ${protocolo} mudou durante a execução. Nada foi gravado: rode de novo.`);
    this.name = "ConflitoDeVersao";
  }
}

/** ADR-0003: o banco não ficou como o plano calculado. A transação é desfeita. */
export class ConferenciaFalhou extends Error {
  constructor(mensagem: string) {
    super(`Conferência no destino falhou: ${mensagem}. Nada foi gravado.`);
    this.name = "ConferenciaFalhou";
  }
}

/** O nome de cada campo do estado na tabela, para a trilha de alterações. */
const COLUNA: Record<CampoDoEstado, string> = {
  area: "area",
  status: "status",
  dataConclusao: "data_conclusao",
  destino: "destino",
  estagioHub: "estagio_hub",
  estagioCentral: "estagio_central",
};

/** Mudou área, status ou destino: o período do histórico (SCD2) fecha e outro abre. */
const abrePeriodo = (m: Mudanca) =>
  m.campos.some((c) => c === "area" || c === "status" || c === "destino");

/**
 * O cadastro de cada parceiro da carteira, pelo nome normalizado (RN-01, "Como nasce a linha"). Cada alias do parceiro
 * (RN-13) aponta para o mesmo cadastro: a linha com a grafia reconhecida nasce com o parceiro dela.
 */
async function lerCadastro(tx: Transacao): Promise<Map<string, CadastroDoParceiro>> {
  const { rows } = await tx.execute<{
    id: number;
    nome: string;
    regiao: string;
    cidade_hub: string;
    cidades: string[];
    analista_hub: string;
    analista_central: string;
    central_ativo: boolean;
  }>(sql`
    select p.id, p.nome_normalizado as nome, p.regiao, p.cidade_hub,
      array(select f.cidade from crp.filiais f where f.regiao = p.regiao order by f.codigo) as cidades,
      h.nome as analista_hub, c.nome as analista_central, c.ativo as central_ativo
    from crp.parceiros_carteira p
    join crp.equipe h on h.id = p.analista_hub_id
    join crp.equipe c on c.id = p.analista_central_id
    where p.ativo
    union all
    select p.id, a.nome_normalizado as nome, p.regiao, p.cidade_hub,
      array(select f.cidade from crp.filiais f where f.regiao = p.regiao order by f.codigo) as cidades,
      h.nome as analista_hub, c.nome as analista_central, c.ativo as central_ativo
    from crp.parceiro_aliases a
    join crp.parceiros_carteira p on p.id = a.parceiro_id
    join crp.equipe h on h.id = p.analista_hub_id
    join crp.equipe c on c.id = p.analista_central_id
    where p.ativo`);
  return new Map(
    rows.map((r) => [
      r.nome,
      {
        id: r.id,
        regiao: r.regiao,
        cidadeHub: r.cidade_hub,
        cidadesDaRegiao: r.cidades,
        analistaHub: r.analista_hub,
        analistaCentral: r.analista_central,
        analistaCentralAtivo: r.central_ativo,
      },
    ]),
  );
}

/**
 * As mudanças de estado do dia num `UPDATE … FROM` por lote (#209): os protocolos, a versão que a execução leu e o
 * estado "depois" completo dos seis campos vão num parâmetro JSON só, como na carga em massa (#61). Cada `UPDATE` de um
 * protocolo era uma ida e volta ao banco, e na Neon cada uma custava ~190 ms.
 *
 * O estado completo, e não só os campos que mudaram, porque o lote tem uma lista de colunas só. É o mesmo resultado:
 * o filtro pela versão (ADR-0009) garante que os campos que não mudaram ainda estão como a execução os leu. O
 * `coalesce` com o valor atual não serviria, porque `data_conclusao` volta a nula quando o protocolo reabre (RN-05).
 * O motor roda como `orv_engine`, e os gatilhos das equipes não fazem nada para ele; o da versão sobe uma vez por linha.
 * Um protocolo a menos no `RETURNING` é um `ConflitoDeVersao`, e a tentativa é refeita no savepoint, como antes.
 */
async function atualizarEmMassa(
  tx: Transacao,
  mudancas: readonly Mudanca[],
  versoes: ReadonlyMap<string, number>,
): Promise<void> {
  const linhas = mudancas.map(({ protocolo, depois }) => {
    const versao = versoes.get(protocolo);
    if (versao === undefined) throw new ConflitoDeVersao(protocolo);
    return {
      protocolo,
      versao,
      area: depois.area,
      status: depois.status,
      data_conclusao: depois.dataConclusao,
      destino: depois.destino,
      estagio_hub: depois.estagioHub,
      estagio_central: depois.estagioCentral,
    };
  });
  for (let i = 0; i < linhas.length; i += LOTE_EM_MASSA) {
    const lote = linhas.slice(i, i + LOTE_EM_MASSA);
    const { rows } = await tx.execute<{ protocolo: string }>(sql`
      update crp.protocolos p
      set area = x.area, status = x.status, data_conclusao = x.data_conclusao, destino = x.destino,
          estagio_hub = x.estagio_hub, estagio_central = x.estagio_central
      from jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) as x(
        protocolo text, versao bigint, area crp.area, status crp.status, data_conclusao date,
        destino crp.destino, estagio_hub text, estagio_central text)
      where p.protocolo = x.protocolo and p.versao = x.versao
      returning p.protocolo`);
    if (rows.length !== lote.length) {
      const alterados = new Set(rows.map((r) => r.protocolo));
      const primeiro = lote.find((l) => !alterados.has(l.protocolo));
      throw new ConflitoDeVersao(primeiro?.protocolo ?? "do lote");
    }
  }
}

/**
 * Grava o dia na CRP: os protocolos novos (RN-01), as mudanças de estado e destino, os períodos do histórico (SCD2)
 * e a trilha de alterações. Cada mudança só vale sobre a versão que a execução leu (controle otimista).
 */
async function gravarNaCrp(
  tx: Transacao,
  execucaoId: string,
  dia: string,
  novos: readonly LinhaTipada[],
  mudancas: readonly Mudanca[],
  versoes: ReadonlyMap<string, number>,
): Promise<void> {
  const { protocolos, protocolosHistorico, alteracoes } = schema;

  if (novos.length > 0) {
    const cadastro = await lerCadastro(tx);
    const nascidos = novos.map((linha) => {
      const doParceiro = cadastro.get(linha.parceiroNormalizado ?? "");
      if (!doParceiro) throw new Error(`O parceiro da linha ${linha.linha} saiu da carteira`);
      return nascer(linha, doParceiro, dia);
    });
    await emLotes(nascidos, (lote) => tx.insert(protocolos).values(lote));
    await emLotes(
      nascidos.map(({ protocolo, area, status, destino }) => ({
        protocolo,
        area,
        status,
        destino,
        validoDe: dia,
        execucaoId,
      })),
      (lote) => tx.insert(protocolosHistorico).values(lote),
    );
  }

  await atualizarEmMassa(tx, mudancas, versoes);

  const comPeriodoNovo = mudancas.filter(abrePeriodo);
  await emLotes(
    comPeriodoNovo.map((m) => m.protocolo),
    (lote) =>
      tx
        .update(protocolosHistorico)
        .set({ validoAte: dia })
        .where(
          and(inArray(protocolosHistorico.protocolo, lote), isNull(protocolosHistorico.validoAte)),
        ),
  );
  await emLotes(
    comPeriodoNovo.map(({ protocolo, depois }) => ({
      protocolo,
      area: depois.area,
      status: depois.status,
      destino: depois.destino,
      validoDe: dia,
      execucaoId,
    })),
    (lote) => tx.insert(protocolosHistorico).values(lote),
  );

  await emLotes(
    mudancas.flatMap((m) =>
      m.campos.map((campo) => ({
        origem: "motor" as const,
        execucaoId,
        protocolo: m.protocolo,
        campo: COLUNA[campo],
        antes: m.antes[campo],
        depois: m.depois[campo],
      })),
    ),
    (lote) => tx.insert(alteracoes).values(lote),
  );
}

/**
 * ADR-0003: antes do `COMMIT`, reconta no banco o que deveria ter mudado e compara com o plano. Confere cada
 * protocolo alterado, os períodos abertos por esta execução e que todo protocolo tem exatamente um período aberto,
 * igual ao estado dele.
 */
async function conferir(
  tx: Transacao,
  execucaoId: string,
  novos: number,
  mudancas: readonly Mudanca[],
): Promise<void> {
  const { protocolos } = schema;
  const planejado = new Map(mudancas.map((m) => [m.protocolo, m.depois]));
  const gravados: EstadoDoProtocolo[] = [];
  await emLotes([...planejado.keys()], async (lote) => {
    gravados.push(
      ...(await tx
        .select({
          protocolo: protocolos.protocolo,
          destino: protocolos.destino,
          base: protocolos.base,
          area: protocolos.area,
          status: protocolos.status,
          dataConclusao: protocolos.dataConclusao,
          estagioHub: protocolos.estagioHub,
          estagioCentral: protocolos.estagioCentral,
        })
        .from(protocolos)
        .where(inArray(protocolos.protocolo, lote))),
    );
  });
  if (gravados.length !== planejado.size) {
    throw new ConferenciaFalhou(`${planejado.size - gravados.length} protocolos alterados sumiram`);
  }
  for (const g of gravados) {
    const esperado = planejado.get(g.protocolo);
    const diferente = Object.keys(COLUNA).find(
      (c) => esperado?.[c as CampoDoEstado] !== g[c as CampoDoEstado],
    );
    if (diferente) {
      throw new ConferenciaFalhou(`${g.protocolo} ficou com ${diferente} diferente do calculado`);
    }
  }

  const [periodos] = (
    await tx.execute<{ abertos: number; divergentes: number }>(sql`
      select
        (select count(*)::int from crp.protocolos_historico where execucao_id = ${execucaoId}) as abertos,
        (select count(*)::int from crp.protocolos p
          left join crp.protocolos_historico h on h.protocolo = p.protocolo and h.valido_ate is null
          where h.id is null or h.area is distinct from p.area or h.status is distinct from p.status
            or h.destino <> p.destino) as divergentes`)
  ).rows;
  const esperados = novos + mudancas.filter(abrePeriodo).length;
  if (periodos?.abertos !== esperados) {
    throw new ConferenciaFalhou(
      `a execução abriu ${periodos?.abertos} períodos no histórico, e o plano tem ${esperados}`,
    );
  }
  if (periodos.divergentes !== 0) {
    throw new ConferenciaFalhou(
      `${periodos.divergentes} protocolos sem período aberto igual ao estado deles`,
    );
  }
}

/** Por quanto tempo uma janela do limite de taxa do demo fica no banco depois de começar (ADR-0004, item 1). */
export const RETENCAO_DOS_LIMITES = "1 day";

/**
 * Apaga as janelas antigas do limite de taxa do demo (ADR-0004, item 1). As janelas duram minutos, então um dia de
 * retenção já sobra. Usa o relógio do banco, o mesmo de quem conta.
 */
async function limparLimitesDoDemo(tx: Transacao): Promise<void> {
  await tx.execute(
    sql`delete from demo.limites where janela_inicio < now() - ${RETENCAO_DOS_LIMITES}::interval`,
  );
}

/**
 * Deixa em raw, staging e audit.funil_linhas só os últimos 7 dias de negócio que têm dados e, em cada dia, só o
 * detalhe da execução atual e o da gravação concluída (#99): simular o mesmo dia de novo troca o detalhe da simulação
 * anterior em vez de somar outro extrato inteiro. Apagar o extrato leva junto, em cascata, as linhas, o staging e os
 * problemas. `audit.execucoes`, `audit.funil` e `audit.avisos` ficam para sempre.
 */
async function limparJanela(tx: Transacao, execucaoId: string, dia: string): Promise<void> {
  const substituida = (execucao: ReturnType<typeof sql.raw>) => sql`
    ${execucao} <> ${execucaoId} and exists (
      select 1 from audit.execucoes e
      where e.id = ${execucao} and e.dia_negocio = ${dia}
        and not (e.modo = 'gravacao' and e.situacao in ('gravada', 'gravada_com_pendencia_painel')))`;
  await tx.execute(sql`delete from raw.extratos x where ${substituida(sql.raw("x.execucao_id"))}`);
  await tx.execute(
    sql`delete from audit.funil_linhas f where ${substituida(sql.raw("f.execucao_id"))}`,
  );
  await tx.execute(sql`
    delete from raw.extratos where dia_negocio not in (
      select distinct dia_negocio from raw.extratos order by dia_negocio desc limit ${DIAS_NA_JANELA})`);
  await tx.execute(sql`
    delete from audit.funil_linhas f using audit.execucoes e
    where f.execucao_id = e.id and e.dia_negocio not in (
      select distinct e2.dia_negocio from audit.execucoes e2
      where exists (select 1 from audit.funil_linhas f2 where f2.execucao_id = e2.id)
      order by e2.dia_negocio desc limit ${DIAS_NA_JANELA})`);
}
