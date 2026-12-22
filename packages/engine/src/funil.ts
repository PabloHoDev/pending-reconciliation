import { RESULTADOS_DO_FUNIL, type Area, type ResultadoDoFunil, type Status } from "@orvalia/db";
import type { LinhaTipada } from "./extrato.ts";
import { criarBuscaDeParecidos } from "./parecidos.ts";

/**
 * O funil de protocolo novo (RN-01) sobre as linhas já tipadas pelo contrato. É puro: recebe o extrato lido e o que
 * a CRP já sabe (carteira, base do ano, protocolos conhecidos) e devolve o destino e o motivo de cada linha. Quem
 * grava o resultado é a execução (Etapa 2, parte 3).
 */

/** As áreas em que um protocolo pode nascer (RN-01, item 2). */
export const AREAS_DO_FUNIL: ReadonlySet<Area> = new Set<Area>([
  "TRIAGEM_FINANCEIRA",
  "APOIO_RELACIONAMENTO",
  "RELACIONAMENTO_PARCEIRO",
]);

/** Os status em que um protocolo pode nascer (RN-01, item 3). */
export const STATUS_DO_FUNIL: ReadonlySet<Status> = new Set<Status>(["ABERTO", "RECUSADO"]);

/**
 * Os resultados vêm do domínio (`@orvalia/db`), porque são o enum de `audit.funil`. `protocolo_invalido` não está no
 * gabarito do gerador (que nunca estraga o protocolo), mas sem protocolo não dá para conferir os destinos (item 5),
 * então a linha para ali.
 */
export { RESULTADOS_DO_FUNIL, type ResultadoDoFunil };

export interface ContextoDoFunil {
  /** Os nomes da carteira, já passados por `normalizarNome` (RN-01, item 1). */
  carteira: ReadonlySet<string>;
  /**
   * RN-13: as grafias que a gestão reconheceu como de um parceiro ativo da carteira (`crp.parceiro_aliases`),
   * normalizadas. Batem com a carteira no item 1 como o nome dela, e por isso nunca viram aviso de parecido.
   */
  aliases: ReadonlySet<string>;
  /** O ano da única base que recebe protocolos novos (RN-02). Antes dele é backlog; depois, ano sem base. */
  anoDaBase: number;
  /** Protocolos que já estão em algum destino: acompanhamento, arquivo ou devoluções (RN-01, item 5). */
  conhecidos: ReadonlySet<string>;
  /** RN-11: parceiros de fora que a CRP já conhece, normalizados. O nome deles não gera aviso de parecido. */
  foraConhecidos: ReadonlySet<string>;
}

/** RN-11: uma linha de parceiro de fora com nome muito parecido com um da carteira. */
export interface AvisoDeParecido {
  linha: number;
  protocolo: string | null;
  /** O nome como veio no extrato. */
  parceiro: string;
  /** O nome da carteira mais parecido, normalizado. */
  parecidoCom: string;
  similaridade: number;
}

export interface LinhaNoFunil {
  linha: number;
  protocolo: string | null;
  resultado: ResultadoDoFunil;
}

export interface Funil {
  /** O motivo de cada linha, na ordem do extrato (`audit.funil_linhas`). */
  linhas: LinhaNoFunil[];
  /** Quantas linhas terminam em cada resultado (`audit.funil`). */
  contagem: Record<ResultadoDoFunil, number>;
  /** As linhas que viram protocolo hoje, na ordem do extrato. */
  novos: LinhaTipada[];
  avisos: {
    /** RN-01, item 4: protocolos da carteira com depósito num ano que ainda não tem base. */
    anoSemBase: string[];
    /** RN-11: linhas barradas no item 1 cujo nome é muito parecido com um da carteira. */
    parceiroParecido: AvisoDeParecido[];
  };
}

/**
 * O destino de uma linha. `jaNovos` são os protocolos que já entraram neste mesmo extrato: a cópia de um deles é
 * `repetido` (item 6). Um campo que o contrato não conseguiu ler chega `null` e barra a linha no filtro dele: área ou
 * status em branco não estão no funil; valor ilegível ou não positivo não deixa o protocolo nascer (item 7).
 */
export function classificarLinha(
  linha: LinhaTipada,
  contexto: ContextoDoFunil,
  jaNovos: ReadonlySet<string>,
): ResultadoDoFunil {
  const nome = linha.parceiroNormalizado;
  if (nome === null || !(contexto.carteira.has(nome) || contexto.aliases.has(nome))) {
    return "parceiro_fora_da_carteira";
  }
  if (linha.area === null || !AREAS_DO_FUNIL.has(linha.area)) return "area_fora_do_funil";
  if (linha.status === null || !STATUS_DO_FUNIL.has(linha.status)) return "status_fora_do_funil";
  if (linha.dataDeposito === null) return "data_deposito_invalida";
  const ano = Number(linha.dataDeposito.slice(0, 4));
  if (ano < contexto.anoDaBase) return "backlog";
  if (ano > contexto.anoDaBase) return "ano_sem_base";
  if (linha.protocolo === null) return "protocolo_invalido";
  if (contexto.conhecidos.has(linha.protocolo)) return "ja_acompanhado";
  if (jaNovos.has(linha.protocolo)) return "repetido";
  if (linha.valorCentavos === null) return "valor_ilegivel";
  return "novo";
}

export function contagemVazia(): Record<ResultadoDoFunil, number> {
  return Object.fromEntries(RESULTADOS_DO_FUNIL.map((r) => [r, 0])) as Record<
    ResultadoDoFunil,
    number
  >;
}

/** Passa o extrato inteiro pelo funil, na ordem do arquivo. */
export function aplicarFunil(linhas: readonly LinhaTipada[], contexto: ContextoDoFunil): Funil {
  const contagem = contagemVazia();
  const novos: LinhaTipada[] = [];
  const jaNovos = new Set<string>();
  const anoSemBase: string[] = [];
  const parceiroParecido: AvisoDeParecido[] = [];
  const buscarParecido = criarBuscaDeParecidos(contexto.carteira, contexto.foraConhecidos);

  const resultado = linhas.map((linha): LinhaNoFunil => {
    const r = classificarLinha(linha, contexto, jaNovos);
    contagem[r]++;
    if (r === "novo" && linha.protocolo !== null) {
      novos.push(linha);
      jaNovos.add(linha.protocolo);
    }
    if (r === "ano_sem_base" && linha.protocolo !== null) anoSemBase.push(linha.protocolo);
    // RN-01 item 1 e RN-11: o nome parecido não entra, mas vira aviso.
    if (
      r === "parceiro_fora_da_carteira" &&
      linha.parceiro !== null &&
      linha.parceiroNormalizado !== null
    ) {
      const parecido = buscarParecido(linha.parceiroNormalizado);
      if (parecido !== null) {
        parceiroParecido.push({
          linha: linha.linha,
          protocolo: linha.protocolo,
          parceiro: linha.parceiro,
          ...parecido,
        });
      }
    }
    return { linha: linha.linha, protocolo: linha.protocolo, resultado: r };
  });

  return { linhas: resultado, contagem, novos, avisos: { anoSemBase, parceiroParecido } };
}
