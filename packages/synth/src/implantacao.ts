import { ESTAGIOS_DO_ARQUIVO, normalizarNome, schema, type Base } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { sql } from "drizzle-orm";
import { diaUtilAnterior } from "./calendario.ts";
import { ehConcluido, type Estado } from "./ciclo.ts";
import type { Repasse } from "./erp.ts";
import { existe } from "./existe.ts";
import { centavosParaNumeric } from "./gravacao.ts";
import type { Filial, Mundo, ParceiroCarteira } from "./mundo.ts";
import { criarSimulacao } from "./simulacao.ts";

type Banco = ConexaoPGlite["db"];

/** O papel que grava a implantação: o do motor, que escreve em `crp` mas não apaga (menor privilégio). */
export const PAPEL_DA_IMPLANTACAO = "orv_engine";

/** Linhas por `INSERT`: 2 mil protocolos × 15 colunas fica longe do limite de 65 mil parâmetros do Postgres. */
const LOTE = 2000;

const RELACIONAMENTO = new Set(["RELACIONAMENTO_PARCEIRO", "APOIO_RELACIONAMENTO"]);

/** A CRP já tem dados: a implantação acontece uma vez só e não apaga nada. */
export class ImplantacaoRecusada extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ImplantacaoRecusada";
  }
}

/** O que existia nas planilhas antigas no dia da implantação: o cadastro e os protocolos da carteira. */
export interface Legado {
  mundo: Mundo;
  /** O dia útil anterior ao primeiro extrato: o último dia das planilhas antigas. */
  dia: string;
  /** Os repasses da carga inicial, no estado daquele dia. */
  carga: Repasse[];
}

export interface ResumoImplantacao {
  dia: string;
  regioes: number;
  filiais: number;
  equipe: number;
  carteira: number;
  /** RN-11: parceiros de fora que as planilhas já conheciam (`crp.parceiros_fora`). */
  parceirosFora: number;
  acompanhamento: number;
  arquivo: number;
}

/**
 * Reconstrói o legado pela semente: o mesmo mundo e o mesmo ERP aquecido que o `npm run synth` usou, antes do
 * primeiro dia simulado. Não lê arquivo nenhum, então é reprodutível em qualquer máquina.
 */
export function reconstruirLegado(mundo: Mundo, inicio: string): Legado {
  const simulacao = criarSimulacao(mundo, inicio);
  const carga = simulacao.cargaInicial.map((protocolo) =>
    existe(simulacao.erp.repasses.get(protocolo), `repasse ${protocolo}`),
  );
  return { mundo, dia: diaUtilAnterior(inicio), carga };
}

/**
 * A praça do protocolo (RN-01), pelo cadastro do parceiro: numa região com uma filial só, a cidade dela; nas outras,
 * a cidade do hub seguida de "E OUTRAS", porque a guia da região junta várias filiais.
 */
export function pracaDoParceiro(
  parceiro: Pick<ParceiroCarteira, "regiao" | "cidadeHub">,
  filiais: readonly Filial[],
): string {
  const daRegiao = filiais.filter((f) => f.regiao === parceiro.regiao);
  if (daRegiao.length === 1) return existe(daRegiao[0], "filial").cidade;
  return `${parceiro.cidadeHub} E OUTRAS`;
}

/** RN-02: a base sai do ano do depósito. */
export function baseDoDeposito(dataDeposito: string): Base {
  const ano = Number(dataDeposito.slice(0, 4));
  if (ano === 2026) return "2026";
  if (ano === 2024 || ano === 2025) return "2024_2025";
  throw new RangeError(`Depósito em ${ano} não tem base na CRP`);
}

/** RN-06: os estágios de um protocolo que vai para o arquivo. */
export function estagiosDoArquivo(repasse: Pick<Repasse, "area" | "status">): {
  estagioHub: string;
  estagioCentral: string;
} {
  const estorno =
    RELACIONAMENTO.has(repasse.area) &&
    (repasse.status === "ENCERRADO" || repasse.status === "CONTESTADO");
  return {
    estagioHub: estorno ? ESTAGIOS_DO_ARQUIVO.estornoAoParceiro : ESTAGIOS_DO_ARQUIVO.dossieEnviado,
    estagioCentral: ESTAGIOS_DO_ARQUIVO.finalizado,
  };
}

/**
 * Grava a implantação da CRP (a migração das planilhas antigas): regiões, filiais, equipe, carteira, os parceiros
 * de fora já conhecidos (RN-11) e os protocolos da carga inicial. Os concluídos vão para o arquivo do ano (RN-06) com a conclusão no dia da implantação, porque as
 * planilhas antigas não guardavam a data; os outros, para o acompanhamento. Cada protocolo ganha o primeiro período
 * do histórico (SCD2), aberto no dia da implantação. Tudo numa transação, como
 * `orv_engine`: se a CRP já tem dados, recusa sem mexer em nada.
 */
export async function implantarCrp(db: Banco, legado: Legado): Promise<ResumoImplantacao> {
  const {
    regioes,
    filiais,
    membrosEquipe,
    parceirosCarteira,
    parceirosFora,
    protocolos,
    protocolosHistorico,
  } = schema;
  const { mundo, dia, carga } = legado;

  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_IMPLANTACAO}`));
    const ocupadas = await tx.execute<{ tabela: string }>(sql`
      select 'regioes' as tabela from crp.regioes
      union all select 'equipe' from crp.equipe
      union all select 'parceiros_carteira' from crp.parceiros_carteira
      union all select 'parceiros_fora' from crp.parceiros_fora
      union all select 'protocolos' from crp.protocolos
      union all select 'protocolos_historico' from crp.protocolos_historico
      limit 1`);
    if (ocupadas.rows.length > 0) {
      throw new ImplantacaoRecusada(
        `A CRP já foi implantada (crp.${ocupadas.rows[0]?.tabela} tem dados). A implantação acontece uma vez só, num banco novo.`,
      );
    }

    await tx.insert(regioes).values(mundo.regioes.map(({ codigo, nome }) => ({ codigo, nome })));
    await tx.insert(filiais).values(mundo.filiais);
    const equipe = await tx
      .insert(membrosEquipe)
      .values(mundo.equipe)
      .returning({ id: membrosEquipe.id, nome: membrosEquipe.nome });
    const idDoMembro = new Map(equipe.map((m) => [m.nome, m.id]));

    const carteira = await tx
      .insert(parceirosCarteira)
      .values(
        mundo.carteira.map((p) => ({
          nome: p.nome,
          nomeNormalizado: normalizarNome(p.nome),
          regiao: p.regiao,
          cidadeHub: p.cidadeHub,
          analistaHubId: existe(idDoMembro.get(p.analistaHub), `analista ${p.analistaHub}`),
          analistaCentralId: existe(
            idDoMembro.get(p.analistaCentral),
            `analista ${p.analistaCentral}`,
          ),
        })),
      )
      .returning({ id: parceirosCarteira.id, nome: parceirosCarteira.nome });
    const idDoParceiro = new Map(carteira.map((p) => [p.nome, p.id]));
    const conhecidos = mundo.fora.filter((p) => p.conhecidoPelaCrp);
    if (conhecidos.length > 0) {
      await tx
        .insert(parceirosFora)
        .values(conhecidos.map((p) => ({ nome: p.nome, nomeNormalizado: normalizarNome(p.nome) })));
    }
    const parceiroDoCodigo = new Map(mundo.carteira.map((p) => [p.codigo, p]));

    let arquivo = 0;
    const linhas = carga.map((r) => {
      const parceiro = existe(parceiroDoCodigo.get(r.parceiro), `parceiro ${r.parceiro}`);
      const concluido = ehConcluido(`${r.area}/${r.status}` as Estado);
      if (concluido) arquivo++;
      return {
        protocolo: r.protocolo,
        destino: concluido ? ("arquivo" as const) : ("acompanhamento" as const),
        base: baseDoDeposito(r.dataDeposito),
        regiao: parceiro.regiao,
        praca: pracaDoParceiro(parceiro, mundo.filiais),
        parceiroId: existe(idDoParceiro.get(parceiro.nome), `parceiro ${parceiro.nome}`),
        area: r.area,
        status: r.status,
        valor: centavosParaNumeric(r.valorCentavos),
        dataDeposito: r.dataDeposito,
        dataEntrada: r.dataEntrada,
        dataInicio: r.dataEntrada,
        dataConclusao: concluido ? dia : null,
        analistaHub: parceiro.analistaHub,
        analistaCentral: parceiro.analistaCentral,
        ...(concluido ? estagiosDoArquivo(r) : {}),
      };
    });
    for (let i = 0; i < linhas.length; i += LOTE) {
      await tx.insert(protocolos).values(linhas.slice(i, i + LOTE));
    }
    // SCD2: o primeiro período de cada protocolo começa na implantação, sem execução.
    const periodos = linhas.map(({ protocolo, area, status, destino }) => ({
      protocolo,
      area,
      status,
      destino,
      validoDe: dia,
    }));
    for (let i = 0; i < periodos.length; i += LOTE) {
      await tx.insert(protocolosHistorico).values(periodos.slice(i, i + LOTE));
    }

    return {
      dia,
      regioes: mundo.regioes.length,
      filiais: mundo.filiais.length,
      equipe: mundo.equipe.length,
      carteira: mundo.carteira.length,
      parceirosFora: conhecidos.length,
      acompanhamento: linhas.length - arquivo,
      arquivo,
    };
  });
}
