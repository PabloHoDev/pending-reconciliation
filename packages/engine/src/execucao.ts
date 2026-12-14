import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { eq, sql } from "drizzle-orm";
import { atualizarEstados, type ResultadoDosEstados } from "./estados.ts";
import { ExtratoInvalido, lerRegistros, tiparExtrato, type ExtratoLido } from "./extrato.ts";
import { aplicarFunil, RESULTADOS_DO_FUNIL, type Funil } from "./funil.ts";
import { VERSAO_REGRAS } from "./versao.ts";

type Banco = ConexaoPGlite["db"];
type Transacao = Parameters<Parameters<Banco["transaction"]>[0]>[0];

/** O papel com que o motor grava: escreve em raw, staging, crp e audit, e só apaga a janela de 7 dias. */
export const PAPEL_DO_MOTOR = "orv_engine";

/** Seção 4: menos linhas que isso indica um extrato filtrado. */
export const MINIMO_DE_LINHAS = 20_000;

/** A única base que recebe protocolos novos (RN-02), a `2026` de `BASES`. */
export const ANO_DA_BASE = 2026;

/** Quantos dias de negócio ficam em raw, staging e audit.funil_linhas. */
export const DIAS_NA_JANELA = 7;

/** O código de saída de cada situação, que a linha de comando devolve ao agendador. */
export const CODIGOS_DE_SAIDA = { simulada: 0, erro: 1, recusada: 2 } as const;

const VERSAO_MOTOR = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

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
}

export interface ResultadoDaExecucao {
  execucaoId: string;
  situacao: "simulada" | "recusada";
  /** Por que a execução foi recusada. */
  mensagem: string | null;
  /** O funil do dia; `null` quando a execução foi recusada antes dele. */
  funil: Funil | null;
  /** O que o dia faria com os protocolos da CRP (RN-03 a RN-08); `null` quando a execução foi recusada antes. */
  estados: ResultadoDosEstados | null;
  contagens: Record<string, number>;
  temposMs: Record<string, number>;
}

/** `81240` centavos → `"812.40"`, sem passar por ponto flutuante. */
function centavosParaNumeric(centavos: number): string {
  const abs = Math.abs(centavos);
  return `${centavos < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

async function emLotes<T>(linhas: readonly T[], inserir: (lote: T[]) => Promise<unknown>) {
  for (let i = 0; i < linhas.length; i += LOTE) await inserir(linhas.slice(i, i + LOTE));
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
 * da RN-01 (`audit.funil`) e calcula o que o dia faria com os protocolos da CRP (RN-03 a RN-08), sem mexer na CRP. Tudo o que a execução grava entra numa transação, como `orv_engine`.
 * Uma execução recusada pelas travas também é gravada, com o motivo; um erro inesperado desfaz tudo e fica registrado
 * na própria execução, e o erro segue para quem chamou.
 */
export async function simular(db: Banco, entrada: EntradaDaExecucao): Promise<ResultadoDaExecucao> {
  const { execucoes } = schema;
  const [execucao] = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
    return tx
      .insert(execucoes)
      .values({
        diaNegocio: entrada.dia,
        modo: "simulacao",
        versaoMotor: VERSAO_MOTOR,
        versaoRegras: VERSAO_REGRAS,
      })
      .returning({ id: execucoes.id });
  });
  if (!execucao) throw new Error("O banco não devolveu a execução criada");

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
      return executar(tx, execucao.id, entrada);
    });
  } catch (e) {
    await db
      .update(execucoes)
      .set({
        situacao: "erro",
        codigoSaida: CODIGOS_DE_SAIDA.erro,
        terminadaEm: new Date(),
        mensagem: e instanceof Error ? e.message : String(e),
      })
      .where(eq(execucoes.id, execucao.id));
    throw e;
  }
}

async function executar(
  tx: Transacao,
  execucaoId: string,
  entrada: EntradaDaExecucao,
): Promise<ResultadoDaExecucao> {
  const {
    execucoes,
    extratos,
    extratoLinhas,
    extratoStaging,
    problemas,
    funil,
    funilLinhas,
    avisos,
  } = schema;
  const relogio = cronometro();
  const sha256 = createHash("sha256").update(entrada.texto).digest("hex");
  const contagens: Record<string, number> = {};

  const terminar = async (
    situacao: ResultadoDaExecucao["situacao"],
    mensagem: string | null,
    resultadoDoFunil: Funil | null,
    estados: ResultadoDosEstados | null = null,
  ): Promise<ResultadoDaExecucao> => {
    await limparJanela(tx);
    relogio.etapa("limpeza");
    await tx
      .update(execucoes)
      .set({
        situacao,
        codigoSaida: CODIGOS_DE_SAIDA[situacao],
        terminadaEm: new Date(),
        extratoSha256: sha256,
        linhasExtrato: contagens["linhas"] ?? null,
        contagens,
        temposMs: relogio.tempos,
        mensagem,
      })
      .where(eq(execucoes.id, execucaoId));
    return {
      execucaoId,
      situacao,
      mensagem,
      funil: resultadoDoFunil,
      estados,
      contagens,
      temposMs: relogio.tempos,
    };
  };
  const recusar = (mensagem: string) => terminar("recusada", mensagem, null);

  // raw: o CSV como veio. Um arquivo que nem é CSV não chega ao raw.
  let registros: string[][];
  try {
    registros = lerRegistros(entrada.texto);
  } catch (e) {
    if (e instanceof ExtratoInvalido) return recusar(e.message);
    throw e;
  }
  const [cabecalho = [], ...dados] = registros;
  contagens["linhas"] = dados.length;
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
  await emLotes(
    dados.map((campos, i) => ({ extratoId: extrato.id, linha: i + 1, campos })),
    (lote) => tx.insert(extratoLinhas).values(lote),
  );
  relogio.etapa("raw");

  // Contrato e travas da seção 4: o arquivo tem que ser lido inteiro, ser do dia e não estar filtrado.
  let lido: ExtratoLido;
  try {
    lido = tiparExtrato(registros);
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

  const carteira = await tx
    .select({ nome: schema.parceirosCarteira.nomeNormalizado })
    .from(schema.parceirosCarteira);
  if (carteira.length === 0) {
    return recusar("A CRP não tem carteira: rode `npm run implantar` antes do motor");
  }
  const { protocolos } = schema;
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
    })
    .from(protocolos)
    .orderBy(protocolos.protocolo);
  const foraConhecidos = await tx
    .select({ nome: schema.parceirosFora.nomeNormalizado })
    .from(schema.parceirosFora);

  // staging: os campos tipados e os problemas de cada linha.
  await emLotes(
    lido.linhas.map((l) => ({
      extratoId: extrato.id,
      linha: l.linha,
      protocolo: l.protocolo,
      parceiro: l.parceiro,
      parceiroNormalizado: l.parceiroNormalizado,
      area: l.area,
      status: l.status,
      valor: l.valorCentavos === null ? null : centavosParaNumeric(l.valorCentavos),
      dataDeposito: l.dataDeposito,
      dataEntrada: l.dataEntrada,
    })),
    (lote) => tx.insert(extratoStaging).values(lote),
  );
  await emLotes(
    lido.linhas.flatMap((l) =>
      l.problemas.map((codigo) => ({ extratoId: extrato.id, linha: l.linha, codigo })),
    ),
    (lote) => tx.insert(problemas).values(lote),
  );
  contagens["linhas_com_problema"] = lido.linhas.filter((l) => l.problemas.length > 0).length;
  relogio.etapa("staging");

  // Funil da RN-01: a contagem de todos os resultados (zeros inclusive) e o resultado de cada linha.
  const resultado = aplicarFunil(lido.linhas, {
    carteira: new Set(carteira.map((c) => c.nome)),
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
  await emLotes(
    resultado.linhas.map((l) => ({ execucaoId, ...l })),
    (lote) => tx.insert(funilLinhas).values(lote),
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

  return terminar("simulada", null, resultado, estados);
}

/**
 * Deixa em raw, staging e audit.funil_linhas só os últimos 7 dias de negócio que têm dados. Apagar o extrato leva
 * junto, em cascata, as linhas, o staging e os problemas. `audit.execucoes`, `audit.funil` e `audit.avisos` ficam
 * para sempre.
 */
async function limparJanela(tx: Transacao): Promise<void> {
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
