import {
  AREAS_RELACIONAMENTO,
  type Area,
  type Base,
  type Destino,
  type Fase,
  type Status,
} from "@orvalia/db";
import type { LinhaTipada } from "./extrato.ts";
import { derivarFase } from "./fase.ts";

/**
 * Estados e destinos dos protocolos que a CRP já conhece (RN-03, RN-05, RN-06, RN-07 e RN-08). É puro: recebe o que
 * está na CRP e o extrato do dia e devolve, protocolo a protocolo, o estado antes e depois, os avisos e as quebras de
 * regra. Quem grava o resultado é a execução, no modo de gravação.
 *
 * A ordem dentro de um protocolo segue o negócio: primeiro o extrato atualiza área e status (RN-03); a fase nova
 * decide a data de conclusão (RN-05); a devolução roda antes do arquivo (RN-07); e só um concluído que não foi
 * devolvido vai para o arquivo do ano (RN-06).
 */

/** RN-07: o valor de estágio que, nos dois campos, manda o protocolo para devoluções. */
export const ESTAGIO_DEVOLVIDO = "DEVOLVIDO";

/** RN-06: os estágios que o motor grava ao mandar um protocolo para o arquivo. */
export const ESTAGIOS_DO_ARQUIVO = {
  estornoAoParceiro: "ESTORNO AO PARCEIRO",
  dossieEnviado: "DOSSIÊ ENVIADO",
  finalizado: "FINALIZADO",
} as const;

/** O que o motor lê e escreve de um protocolo. Os outros campos das equipes ele não toca. */
export interface EstadoDoProtocolo {
  protocolo: string;
  destino: Destino;
  base: Base;
  area: Area | null;
  status: Status | null;
  /** `AAAA-MM-DD`, gravada como valor no dia da conclusão (RN-05). */
  dataConclusao: string | null;
  estagioHub: string | null;
  estagioCentral: string | null;
}

/** Os campos que uma mudança pode alterar, na ordem em que aparecem na auditoria. */
export const CAMPOS_DO_ESTADO = [
  "area",
  "status",
  "dataConclusao",
  "destino",
  "estagioHub",
  "estagioCentral",
] as const satisfies readonly (keyof EstadoDoProtocolo)[];
export type CampoDoEstado = (typeof CAMPOS_DO_ESTADO)[number];

export interface Mudanca {
  protocolo: string;
  antes: EstadoDoProtocolo;
  depois: EstadoDoProtocolo;
  faseAntes: Fase;
  faseDepois: Fase;
  /** Os campos em que `antes` e `depois` diferem, na ordem de `CAMPOS_DO_ESTADO`. */
  campos: CampoDoEstado[];
}

/** RN-08: o campo obrigatório em branco e onde ele apareceu. */
export interface QuebraDeRegra {
  protocolo: string;
  campo: "area" | "status";
  /**
   * `extrato`: a linha do dia veio em branco, e a CRP manteve o valor (vazio nunca apaga). `crp`: o valor na CRP
   * continua em branco depois da atualização, e a fase dele não diz nada.
   */
  origem: "extrato" | "crp";
  /** A linha do extrato, quando a quebra veio dele. */
  linha: number | null;
}

/** RN-05 e RN-06: um protocolo que deixou de ser concluído. */
export interface AvisoDeReaberto {
  protocolo: string;
  /** A última linha do extrato com o protocolo: a que deixou o valor que reabriu. */
  linha: number;
  destino: Destino;
  /** A data de conclusão que ele tinha. No arquivo ela fica; nos outros destinos, sai. */
  dataConclusao: string | null;
}

/** RN-03: um protocolo da CRP que aparece mais de uma vez no extrato. */
export interface AvisoDeRepetido {
  protocolo: string;
  /** A primeira linha em que ele aparece, onde o aviso fica. */
  linha: number;
  /** As linhas do extrato em que ele aparece, na ordem do arquivo. */
  linhas: number[];
}

export interface ResultadoDosEstados {
  /** Só os protocolos com algum campo alterado, na ordem em que a CRP os passou. */
  mudancas: Mudanca[];
  quebras: QuebraDeRegra[];
  avisos: {
    reaberto: AvisoDeReaberto[];
    repetido: AvisoDeRepetido[];
  };
  contagem: {
    /** Protocolos da CRP com ao menos uma linha no extrato. */
    noExtrato: number;
    /** Protocolos com área ou status trocados pelo extrato (RN-03). */
    atualizados: number;
    /** Protocolos cuja fase virou Concluído hoje (RN-05). */
    concluidos: number;
    reabertos: number;
    paraArquivo: number;
    paraDevolucao: number;
    /** RN-07: `DEVOLVIDO` em um estágio só. O protocolo fica onde está e só entra na contagem. */
    devolucaoParcial: number;
    /** Protocolos com alguma quebra de regra (RN-08). */
    quebras: number;
  };
}

/** RN-06: o estágio do hub no arquivo depende de como o protocolo terminou. */
export function estagioHubDoArquivo(area: Area | null, status: Status | null): string {
  const relacionamento = area !== null && (AREAS_RELACIONAMENTO as readonly Area[]).includes(area);
  return relacionamento && (status === "ENCERRADO" || status === "CONTESTADO")
    ? ESTAGIOS_DO_ARQUIVO.estornoAoParceiro
    : ESTAGIOS_DO_ARQUIVO.dossieEnviado;
}

const devolvido = (estagio: string | null) => estagio?.trim().toUpperCase() === ESTAGIO_DEVOLVIDO;

/**
 * Aplica o extrato do dia aos protocolos da CRP. `dia` é o dia de negócio (`AAAA-MM-DD`), que vira a data de
 * conclusão de quem conclui hoje. Uma linha sem protocolo legível não alcança nenhum protocolo.
 */
export function atualizarEstados(
  protocolos: readonly EstadoDoProtocolo[],
  linhas: readonly LinhaTipada[],
  dia: string,
): ResultadoDosEstados {
  const doExtrato = new Map<string, LinhaTipada[]>();
  for (const linha of linhas) {
    if (linha.protocolo === null) continue;
    const ocorrencias = doExtrato.get(linha.protocolo);
    if (ocorrencias) ocorrencias.push(linha);
    else doExtrato.set(linha.protocolo, [linha]);
  }

  const resultado: ResultadoDosEstados = {
    mudancas: [],
    quebras: [],
    avisos: { reaberto: [], repetido: [] },
    contagem: {
      noExtrato: 0,
      atualizados: 0,
      concluidos: 0,
      reabertos: 0,
      paraArquivo: 0,
      paraDevolucao: 0,
      devolucaoParcial: 0,
      quebras: 0,
    },
  };
  const { contagem } = resultado;

  for (const antes of protocolos) {
    const depois: EstadoDoProtocolo = { ...antes };
    const ocorrencias = doExtrato.get(antes.protocolo) ?? [];
    const quebras: QuebraDeRegra[] = [];
    if (ocorrencias.length > 0) contagem.noExtrato++;
    const [primeira] = ocorrencias;
    if (primeira && ocorrencias.length > 1) {
      resultado.avisos.repetido.push({
        protocolo: antes.protocolo,
        linha: primeira.linha,
        linhas: ocorrencias.map((l) => l.linha),
      });
    }

    // RN-03: cada ocorrência atualiza, na ordem do arquivo. Vazio nunca apaga, mas é apontado (RN-08).
    for (const linha of ocorrencias) {
      if (linha.area !== null) depois.area = linha.area;
      else
        quebras.push({
          protocolo: antes.protocolo,
          campo: "area",
          origem: "extrato",
          linha: linha.linha,
        });
      if (linha.status !== null) depois.status = linha.status;
      else {
        quebras.push({
          protocolo: antes.protocolo,
          campo: "status",
          origem: "extrato",
          linha: linha.linha,
        });
      }
    }
    if (depois.area !== antes.area || depois.status !== antes.status) contagem.atualizados++;
    // RN-08: em branco depois da atualização, a fase cairia em "Em tratativa" e esconderia o problema.
    if (depois.area === null)
      quebras.push({ protocolo: antes.protocolo, campo: "area", origem: "crp", linha: null });
    if (depois.status === null) {
      quebras.push({ protocolo: antes.protocolo, campo: "status", origem: "crp", linha: null });
    }
    if (quebras.length > 0) {
      contagem.quebras++;
      resultado.quebras.push(...quebras);
    }

    // RN-05: a data de conclusão é gravada no dia em que a fase vira Concluído; o reaberto a perde, menos no arquivo.
    const faseAntes = derivarFase(antes.area, antes.status);
    const faseDepois = derivarFase(depois.area, depois.status);
    const concluido = faseDepois === "CONCLUIDO";
    if (concluido && faseAntes !== "CONCLUIDO") contagem.concluidos++;
    if (concluido && depois.dataConclusao === null) depois.dataConclusao = dia;
    // Só o extrato muda a fase, então o reaberto sempre tem a linha que o reabriu.
    const ultima = ocorrencias.at(-1);
    if (!concluido && faseAntes === "CONCLUIDO" && ultima) {
      contagem.reabertos++;
      resultado.avisos.reaberto.push({
        protocolo: antes.protocolo,
        linha: ultima.linha,
        destino: antes.destino,
        dataConclusao: antes.dataConclusao,
      });
    }
    // RN-06: no arquivo, o reaberto só gera aviso; a data fica, porque não existe arquivado sem ela.
    if (!concluido && antes.destino !== "arquivo") depois.dataConclusao = null;

    if (antes.destino === "acompanhamento") {
      const hub = devolvido(antes.estagioHub);
      const central = devolvido(antes.estagioCentral);
      if (hub && central) {
        // RN-07: antes do arquivo, esteja aberto ou concluído.
        depois.destino = "devolucao";
        contagem.paraDevolucao++;
      } else {
        if (hub || central) contagem.devolucaoParcial++;
        if (concluido) {
          // RN-06: na mesma execução, com os estágios do arquivo.
          depois.destino = "arquivo";
          depois.estagioHub = estagioHubDoArquivo(depois.area, depois.status);
          depois.estagioCentral = ESTAGIOS_DO_ARQUIVO.finalizado;
          contagem.paraArquivo++;
        }
      }
    }

    const campos = CAMPOS_DO_ESTADO.filter((campo) => depois[campo] !== antes[campo]);
    if (campos.length > 0) {
      resultado.mudancas.push({
        protocolo: antes.protocolo,
        antes,
        depois,
        faseAntes,
        faseDepois,
        campos,
      });
    }
  }
  return resultado;
}
