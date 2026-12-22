import {
  SITUACOES_GRAVADAS,
  type BancoDaCrp,
  type DefeitoDaSimulacao,
  type TransacaoDaCrp,
} from "@orvalia/db";
import { derivarFase, VERSAO_REGRAS } from "@orvalia/engine";
import { simular, type ResultadoDaExecucao } from "@orvalia/engine/execucao";
import { sql } from "drizzle-orm";
import { lerDefeito } from "../lib/simulacao.ts";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { chaveDoIp, consumir, SegredoDoLimiteInvalido } from "./limite.ts";

/**
 * "Simular agora" (#129, ADR-0004, item 2, e ADR-0013): o visitante roda o motor em modo simulação sobre o extrato da
 * última gravação, com ou sem um defeito injetado, e vê o que o dia faria com a CRP sem gravar nada nela. O servidor
 * confere, nesta ordem:
 *
 * 1. o defeito pedido. Pedido malformado não gasta a cota de ninguém;
 * 2. o cache: a mesma simulação (dia, defeito e assinatura) devolve a execução que já rodou, sem gastar a cota;
 * 3. o limite de taxa por IP (ação `simulacao`);
 * 4. a trava: uma simulação por vez no banco inteiro. Quem chega com outra rodando recebe a recusa, sem esperar.
 *
 * Tudo roda como `orv_simulacao`, que carrega o extrato e registra a execução, mas não escreve na CRP.
 */

/** ADR-0013: o papel da simulação pela aplicação. O login da aplicação o recebe sem herdar. */
export const PAPEL_DA_SIMULACAO = "orv_simulacao";

/**
 * Chave da trava consultiva da simulação: uma por vez (ADR-0004, item 2). É diferente da trava da gravação
 * (`CHAVE_DA_TRAVA_DE_GRAVACAO`): a simulação não espera a gravação, e a gravação não espera a simulação.
 */
export const CHAVE_DA_TRAVA_DA_SIMULACAO = 20_260_129;

/** Quantas linhas o extrato filtrado mantém: bem abaixo do mínimo da seção 4 (20 mil). */
export const LINHAS_DO_EXTRATO_FILTRADO = 3000;

export type ResultadoDaSimulacao =
  | { ok: true; execucaoId: string; doCache: boolean }
  | {
      ok: false;
      motivo: "pedido" | "limite" | "ocupada" | "sem_extrato" | "indisponivel" | "erro";
      mensagem: string;
    };

const OCUPADA = "Outra simulação está rodando agora. Tente de novo em instantes.";

interface Fonte {
  execucaoId: string;
  dia: string;
  extratoId: string;
}

async function linhas<T>(tx: TransacaoDaCrp, consulta: ReturnType<typeof sql>): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

const SITUACOES = sql.raw(SITUACOES_GRAVADAS.map((s) => `'${s}'`).join(", "));

/** As gravações que ainda têm o extrato em raw (janela de 7 dias), da mais recente para a mais antiga. */
async function gravacoesComExtrato(tx: TransacaoDaCrp, limite: number): Promise<Fonte[]> {
  return linhas<Fonte>(
    tx,
    sql`select e.id::text as "execucaoId", e.dia_negocio::text as dia, x.id::text as "extratoId"
        from audit.execucoes e join raw.extratos x on x.execucao_id = e.id
        where e.modo = 'gravacao' and e.situacao in (${SITUACOES})
        order by e.dia_negocio desc limit ${limite}`,
  );
}

/**
 * O que decide se a simulação de ontem ainda vale (ADR-0013): a versão das regras, a gravação de onde vem o extrato
 * e a última alteração de protocolo (das equipes ou do motor) e do cadastro. As trilhas só recebem insert, então o
 * maior id muda a cada edição, em qualquer protocolo.
 */
async function assinaturaDaSimulacao(tx: TransacaoDaCrp, fonte: Fonte): Promise<string> {
  const [ultimas] = await linhas<{ alteracao: string; cadastro: string }>(
    tx,
    sql`select coalesce((select max(id) from audit.alteracoes), 0)::text as alteracao,
               coalesce((select max(id) from audit.alteracoes_cadastro), 0)::text as cadastro`,
  );
  return [
    `regras ${VERSAO_REGRAS}`,
    `fonte ${fonte.execucaoId}`,
    `alteracao ${ultimas?.alteracao ?? "0"}`,
    `cadastro ${ultimas?.cadastro ?? "0"}`,
  ].join("; ");
}

async function doCache(
  tx: TransacaoDaCrp,
  fonte: Fonte,
  defeito: DefeitoDaSimulacao,
  assinatura: string,
): Promise<string | undefined> {
  const [linha] = await linhas<{ id: string }>(
    tx,
    sql`select execucao_id::text as id from demo.simulacoes
        where dia = ${fonte.dia} and defeito = ${defeito} and assinatura = ${assinatura}`,
  );
  return linha?.id;
}

/** Campo do CSV como o ERP exporta: aspas só onde precisa (`;`, aspas ou quebra de linha). */
function campoCsv(valor: string): string {
  return /[";\r\n]/.test(valor) ? `"${valor.replaceAll('"', '""')}"` : valor;
}

/** `2026-02-03` → `EXR_20260203.csv`, o nome do arquivo do dia. */
export function nomeDoArquivo(dia: string): string {
  return `EXR_${dia.replaceAll("-", "")}.csv`;
}

/**
 * Remonta o CSV do extrato a partir do raw (o arquivo como veio, linha a linha). Com `filtrado`, fica uma amostra
 * espaçada e sempre a mesma, na ordem original.
 */
async function extratoDoRaw(
  tx: TransacaoDaCrp,
  extratoId: string,
  filtrado: boolean,
): Promise<string> {
  const [cabecalho] = await linhas<{ cabecalho: string[]; linhas: number }>(
    tx,
    sql`select cabecalho, linhas from raw.extratos where id = ${extratoId}::uuid`,
  );
  if (cabecalho === undefined) throw new Error("O extrato da gravação saiu da janela");
  const passo = filtrado
    ? Math.max(1, Math.floor(cabecalho.linhas / LINHAS_DO_EXTRATO_FILTRADO))
    : 1;
  const dados = await linhas<{ campos: string[] }>(
    tx,
    sql`select campos from raw.extrato_linhas
        where extrato_id = ${extratoId}::uuid and (linha - 1) % ${passo} = 0
        order by linha limit ${filtrado ? LINHAS_DO_EXTRATO_FILTRADO : cabecalho.linhas}`,
  );
  const saida = [cabecalho.cabecalho.map(campoCsv).join(";")];
  for (const { campos } of dados) saida.push(campos.map(campoCsv).join(";"));
  return `${saida.join("\r\n")}\r\n`;
}

/** Uma linha da lista que as abas da simulação mostram, nas colunas da conferência de uma gravação. */
export interface ProtocoloDaSimulacao {
  protocolo: string;
  nasceu: boolean;
  /** Só nos novos, que a CRP ainda não tem: o parceiro e o valor vêm do extrato. */
  parceiro_normalizado: string | null;
  valor: number | null;
  area_antes: string | null;
  area: string | null;
  status_antes: string | null;
  status: string | null;
  fase_antes: string | null;
  fase: string | null;
  destino_antes: string | null;
  destino: string | null;
}

/** O que a simulação faria na CRP, protocolo a protocolo: os novos (RN-01) e as mudanças (RN-03 a RN-07). */
export function protocolosDaSimulacao(r: ResultadoDaExecucao): ProtocoloDaSimulacao[] {
  const novos: ProtocoloDaSimulacao[] = (r.funil?.novos ?? []).map((l) => ({
    protocolo: l.protocolo ?? "",
    nasceu: true,
    parceiro_normalizado: l.parceiroNormalizado,
    valor: l.valorCentavos === null ? null : l.valorCentavos / 100,
    area_antes: null,
    area: l.area,
    status_antes: null,
    status: l.status,
    fase_antes: null,
    fase: derivarFase(l.area, l.status),
    destino_antes: null,
    destino: "acompanhamento",
  }));
  const mudancas: ProtocoloDaSimulacao[] = (r.estados?.mudancas ?? []).map((m) => ({
    protocolo: m.protocolo,
    nasceu: false,
    parceiro_normalizado: null,
    valor: null,
    area_antes: m.antes.area,
    area: m.depois.area,
    status_antes: m.antes.status,
    status: m.depois.status,
    fase_antes: m.faseAntes,
    fase: m.faseDepois,
    destino_antes: m.antes.destino,
    destino: m.depois.destino,
  }));
  return [...novos, ...mudancas];
}

/** As fontes da simulação: o extrato de onde ela parte e o que ela entrega ao motor como o arquivo do dia. */
async function escolherFonte(
  tx: TransacaoDaCrp,
  defeito: DefeitoDaSimulacao,
): Promise<{ fonte: Fonte; extratoId: string } | { erro: string }> {
  const [fonte, anterior] = await gravacoesComExtrato(tx, 2);
  if (fonte === undefined) {
    return {
      erro: "Ainda não há dia gravado com o extrato na janela de 7 dias: a simulação parte do extrato da última gravação.",
    };
  }
  if (defeito !== "extrato_velho") return { fonte, extratoId: fonte.extratoId };
  if (anterior === undefined) {
    return {
      erro: "O extrato velho é o do dia gravado antes do último, e só há um dia gravado na janela.",
    };
  }
  return { fonte, extratoId: anterior.extratoId };
}

function comoSimulacao<T>(
  db: BancoDaAplicacao,
  corpo: (tx: TransacaoDaCrp) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_SIMULACAO}`));
    return corpo(tx);
  });
}

export interface OpcoesDaSimulacaoPelaTela {
  /** Só para testes: roda dentro da trava, antes do motor. */
  aoTravar?: () => Promise<void>;
}

export async function simularPelaTela(
  db: BancoDaAplicacao,
  entrada: unknown,
  { ip, segredo, limite, agora }: ContextoDaRequisicao,
  opcoes: OpcoesDaSimulacaoPelaTela = {},
): Promise<ResultadoDaSimulacao> {
  const defeito = lerDefeito(entrada);
  if (defeito === undefined) {
    return { ok: false, motivo: "pedido", mensagem: "Defeito desconhecido." };
  }

  // 2. O cache, antes da cota: repetir a mesma simulação não custa nada a ninguém.
  const antes = await comoSimulacao(db, async (tx) => {
    const escolha = await escolherFonte(tx, defeito);
    if ("erro" in escolha) return escolha;
    const assinatura = await assinaturaDaSimulacao(tx, escolha.fonte);
    return { id: await doCache(tx, escolha.fonte, defeito, assinatura) };
  });
  if ("erro" in antes) return { ok: false, motivo: "sem_extrato", mensagem: antes.erro };
  if (antes.id !== undefined) return { ok: true, execucaoId: antes.id, doCache: true };

  // 3. O limite de taxa por IP.
  let chave: string;
  try {
    chave = chaveDoIp(ip, segredo);
  } catch (e) {
    if (!(e instanceof SegredoDoLimiteInvalido)) throw e;
    return {
      ok: false,
      motivo: "indisponivel",
      mensagem: "Simulação indisponível: o servidor está sem o segredo do limite de taxa.",
    };
  }
  const consumo = await consumir(db, "simulacao", chave, limite, agora);
  if (!consumo.permitido) {
    return {
      ok: false,
      motivo: "limite",
      mensagem: `Muitas simulações seguidas deste endereço. Tente de novo em ${consumo.tenteEmSegundos} s.`,
    };
  }

  // 4. Uma por vez, sem fila: a trava se solta no fim da transação.
  let falhou = false;
  const resultado = await comoSimulacao(db, async (tx): Promise<ResultadoDaSimulacao> => {
    const [trava] = await linhas<{ livre: boolean }>(
      tx,
      sql`select pg_try_advisory_xact_lock(${CHAVE_DA_TRAVA_DA_SIMULACAO}) as livre`,
    );
    if (trava?.livre !== true) return { ok: false, motivo: "ocupada", mensagem: OCUPADA };
    await opcoes.aoTravar?.();

    // Quem rodou enquanto esta esperava a cota pode ter deixado a mesma simulação pronta.
    const escolha = await escolherFonte(tx, defeito);
    if ("erro" in escolha) return { ok: false, motivo: "sem_extrato", mensagem: escolha.erro };
    const { fonte } = escolha;
    const assinatura = await assinaturaDaSimulacao(tx, fonte);
    const pronta = await doCache(tx, fonte, defeito, assinatura);
    if (pronta !== undefined) return { ok: true, execucaoId: pronta, doCache: true };

    const texto = await extratoDoRaw(tx, escolha.extratoId, defeito === "extrato_filtrado");
    let r: ResultadoDaExecucao;
    try {
      // A transação vira savepoint dentro desta: o motor registra a execução, até o erro, e a trava segue com ela.
      r = await simular(
        tx as unknown as BancoDaCrp,
        { dia: fonte.dia, arquivo: nomeDoArquivo(fonte.dia), texto },
        { papel: PAPEL_DA_SIMULACAO },
      );
    } catch {
      // O motor já registrou o erro na execução, com o motivo (`mensagemDoErro`); a tela não mostra o detalhe.
      falhou = true;
      return {
        ok: false,
        motivo: "erro",
        mensagem: "A simulação falhou. O motivo ficou registrado no histórico de execuções.",
      };
    }
    await tx.execute(
      sql`insert into demo.simulacoes (execucao_id, dia, defeito, assinatura, protocolos)
          values (${r.execucaoId}::uuid, ${fonte.dia}, ${defeito}, ${assinatura},
                  ${JSON.stringify(protocolosDaSimulacao(r))}::jsonb)`,
    );
    return { ok: true, execucaoId: r.execucaoId, doCache: false };
  });
  if (falhou) console.error("Simulação pela aplicação terminou com erro; veja audit.execucoes.");
  return resultado;
}
