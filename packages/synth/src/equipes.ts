import { ESTAGIO_DEVOLVIDO, ESTAGIOS_DAS_EQUIPES, schema } from "@orvalia/db";
import type { BancoDaCrp, TransacaoDaCrp } from "@orvalia/db";
import { eq, sql } from "drizzle-orm";
import { criarAleatorio } from "./aleatorio.ts";

/**
 * As edições das equipes na CRP (seção 6 do negócio, #51). O hub e a Central trabalham os protocolos do
 * acompanhamento: anotam estágio e observação e, às vezes, marcam `DEVOLVIDO`. Nos dois estágios, o protocolo vai para
 * devoluções na próxima gravação (RN-07); num só, fica onde está e só entra na contagem.
 *
 * É reprodutível pela semente, como o resto do gerador: o destino de cada protocolo (devolvido nos dois estágios, num
 * só ou em nenhum) depende só da semente e do protocolo, e as edições comuns, da semente, do protocolo e do dia. O
 * gabarito da RN-07 é calculado pela regra, sem importar o motor.
 */

/** O valor de estágio que, nos dois campos, manda o protocolo para devoluções (RN-07). */
export const DEVOLVIDO = ESTAGIO_DEVOLVIDO;

/** RN-12: o catálogo de cada equipe, sem o `DEVOLVIDO`, que só sai do destino sorteado. */
const doDiaADia = (lista: readonly string[]) => lista.filter((e) => e !== ESTAGIO_DEVOLVIDO);

export const PARAMETROS_EQUIPES = {
  /** Seção 6: ~1 % dos protocolos com `DEVOLVIDO` nos dois estágios e outro ~1 % em um só. */
  devolvidoNosDois: 0.01,
  devolvidoNumSo: 0.01,
  /** A marca chega entre 1 e 15 dias corridos depois do início do protocolo. */
  diasAteAMarca: { min: 1, max: 15 },
  /** Por dia, a chance de um protocolo do acompanhamento receber uma anotação comum de uma das equipes. */
  anotacaoPorDia: 0.02,
  /** Estágios do dia a dia, do catálogo de cada equipe (RN-12). Nenhum é `DEVOLVIDO`. */
  estagios: {
    hub: doDiaADia(ESTAGIOS_DAS_EQUIPES.hub),
    central: doDiaADia(ESTAGIOS_DAS_EQUIPES.central),
  },
} as const;

/** O que as equipes veem de um protocolo do acompanhamento. */
export interface ProtocoloDaEquipe {
  protocolo: string;
  /** `AAAA-MM-DD`. */
  dataInicio: string;
  estagioHub: string | null;
  estagioCentral: string | null;
  versao: number;
}

type CampoDaEquipe = "estagioHub" | "estagioCentral" | "obsHub" | "obsCentral";

export interface Edicao {
  protocolo: string;
  /** A versão lida: a edição só vale sobre ela (controle otimista, como na aplicação). */
  versao: number;
  campos: Partial<Record<CampoDaEquipe, string>>;
}

/** Gabarito da RN-07 para a gravação seguinte às edições do dia. */
export interface GabaritoDasEquipes {
  dia: string;
  /** Protocolos do acompanhamento com `DEVOLVIDO` nos dois estágios: vão para devoluções. */
  paraDevolucao: string[];
  /** Com `DEVOLVIDO` em um estágio só: ficam onde estão e só entram na contagem. */
  devolucaoParcial: string[];
  /** Quantos protocolos as equipes editaram hoje. */
  editados: number;
}

export type DestinoDaEquipe = "nos_dois" | "so_hub" | "so_central" | "nenhum";

/** O destino de um protocolo nas mãos das equipes e o dia, contado do início, em que a marca chega. */
export function destinoDaEquipe(
  semente: number,
  protocolo: string,
): { destino: DestinoDaEquipe; diasAteAMarca: number } {
  const p = PARAMETROS_EQUIPES;
  const aleatorio = criarAleatorio(semente, "equipes").derivar("destino").derivar(protocolo);
  const sorteio = aleatorio.proximo();
  const diasAteAMarca = aleatorio.inteiro(p.diasAteAMarca.min, p.diasAteAMarca.max);
  if (sorteio < p.devolvidoNosDois) return { destino: "nos_dois", diasAteAMarca };
  if (sorteio < p.devolvidoNosDois + p.devolvidoNumSo) {
    return { destino: aleatorio.chance(0.5) ? "so_hub" : "so_central", diasAteAMarca };
  }
  return { destino: "nenhum", diasAteAMarca };
}

const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/** `2026-01-07` → `07/01`. */
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/**
 * Decide as edições do dia sobre os protocolos do acompanhamento e devolve o gabarito da RN-07 do estado que fica
 * depois delas. Puro: quem grava é `editarCrp`.
 */
export function decidirEdicoes(
  protocolos: readonly ProtocoloDaEquipe[],
  dia: string,
  semente: number,
): { edicoes: Edicao[]; gabarito: GabaritoDasEquipes } {
  const p = PARAMETROS_EQUIPES;
  const edicoes: Edicao[] = [];
  const paraDevolucao: string[] = [];
  const devolucaoParcial: string[] = [];

  for (const atual of protocolos) {
    const campos: Edicao["campos"] = {};
    const { destino, diasAteAMarca } = destinoDaEquipe(semente, atual.protocolo);
    const marcar = destino !== "nenhum" && diasEntre(atual.dataInicio, dia) >= diasAteAMarca;
    if (marcar && (destino === "nos_dois" || destino === "so_hub")) campos.estagioHub = DEVOLVIDO;
    if (marcar && (destino === "nos_dois" || destino === "so_central")) {
      campos.estagioCentral = DEVOLVIDO;
    }

    // A anotação comum nunca escreve por cima de uma marca de devolvido.
    const doDia = criarAleatorio(semente, "equipes")
      .derivar("anotacao")
      .derivar(`${dia}/${atual.protocolo}`);
    if (doDia.chance(p.anotacaoPorDia)) {
      const hub = doDia.chance(0.5);
      const estagio = doDia.escolher(hub ? p.estagios.hub : p.estagios.central);
      const obs = `${estagio.toLowerCase()} em ${diaMes(dia)}`;
      if (hub && campos.estagioHub === undefined && atual.estagioHub !== DEVOLVIDO) {
        Object.assign(campos, { estagioHub: estagio, obsHub: obs });
      } else if (
        !hub &&
        campos.estagioCentral === undefined &&
        atual.estagioCentral !== DEVOLVIDO
      ) {
        Object.assign(campos, { estagioCentral: estagio, obsCentral: obs });
      }
    }

    // Só entra como edição o que muda alguma coisa.
    if (campos.estagioHub === atual.estagioHub) delete campos.estagioHub;
    if (campos.estagioCentral === atual.estagioCentral) delete campos.estagioCentral;
    if (Object.keys(campos).length > 0) {
      edicoes.push({ protocolo: atual.protocolo, versao: atual.versao, campos });
    }

    const hub = campos.estagioHub ?? atual.estagioHub;
    const central = campos.estagioCentral ?? atual.estagioCentral;
    if (hub === DEVOLVIDO && central === DEVOLVIDO) paraDevolucao.push(atual.protocolo);
    else if (hub === DEVOLVIDO || central === DEVOLVIDO) devolucaoParcial.push(atual.protocolo);
  }

  return {
    edicoes,
    gabarito: { dia, paraDevolucao, devolucaoParcial, editados: edicoes.length },
  };
}

/** O papel com que as equipes editam: o da aplicação, que só altera os campos delas (RN-09). */
export const PAPEL_DAS_EQUIPES = "orv_web";

/**
 * Quem as edições simuladas dizem ter feito (`orv.usuario`): toda edição como `orv_web` vai para `audit.alteracoes`
 * com o autor, e sem autor o banco a recusa (migration `0019`).
 */
export const USUARIO_DAS_EQUIPES = "equipes simuladas (gerador)";

type Banco = BancoDaCrp;

/** Alguém alterou o protocolo depois que as equipes o leram. */
export class EdicaoEmConflito extends Error {
  constructor(protocolo: string) {
    super(`O protocolo ${protocolo} mudou enquanto as equipes o editavam`);
    this.name = "EdicaoEmConflito";
  }
}

/** Quantas edições vão em cada `UPDATE`: o parâmetro JSON de um lote fica abaixo de 2 MB. */
const EDICOES_POR_LOTE = 10_000;

/**
 * As edições do dia num `UPDATE … FROM` por lote (#209), com a versão que as equipes leram. Campo que a edição não
 * mexe vai nulo e fica como está (`coalesce`): as equipes nunca apagam um campo, só escrevem estágio e observação. O
 * gatilho da trilha (`crp.registrar_alteracao_da_equipe`) é por linha e só registra o campo que mudou.
 */
async function gravarEdicoes(tx: TransacaoDaCrp, edicoes: readonly Edicao[]): Promise<void> {
  const linhas = edicoes.map(({ protocolo, versao, campos }) => ({
    protocolo,
    versao,
    estagio_hub: campos.estagioHub ?? null,
    obs_hub: campos.obsHub ?? null,
    estagio_central: campos.estagioCentral ?? null,
    obs_central: campos.obsCentral ?? null,
  }));
  for (let i = 0; i < linhas.length; i += EDICOES_POR_LOTE) {
    const lote = linhas.slice(i, i + EDICOES_POR_LOTE);
    const { rows } = await tx.execute(sql`
      update crp.protocolos p
      set estagio_hub = coalesce(x.estagio_hub, p.estagio_hub), obs_hub = coalesce(x.obs_hub, p.obs_hub),
          estagio_central = coalesce(x.estagio_central, p.estagio_central),
          obs_central = coalesce(x.obs_central, p.obs_central)
      from jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) as x(
        protocolo text, versao bigint, estagio_hub text, obs_hub text, estagio_central text, obs_central text)
      where p.protocolo = x.protocolo and p.versao = x.versao
      returning p.protocolo`);
    if (rows.length !== lote.length) {
      const editados = new Set((rows as { protocolo: string }[]).map((r) => r.protocolo));
      const primeiro = lote.find((l) => !editados.has(l.protocolo));
      throw new EdicaoEmConflito(primeiro?.protocolo ?? "do lote");
    }
  }
}

/**
 * As equipes trabalham o acompanhamento no dia `dia`: grava as edições como `orv_web`, numa transação, e devolve o
 * gabarito da RN-07 para a gravação seguinte.
 */
export async function editarCrp(
  db: Banco,
  dia: string,
  semente: number,
): Promise<GabaritoDasEquipes> {
  const { protocolos } = schema;
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DAS_EQUIPES}`));
    await tx.execute(sql`select set_config('orv.usuario', ${USUARIO_DAS_EQUIPES}, true)`);
    const acompanhamento = await tx
      .select({
        protocolo: protocolos.protocolo,
        dataInicio: protocolos.dataInicio,
        estagioHub: protocolos.estagioHub,
        estagioCentral: protocolos.estagioCentral,
        versao: protocolos.versao,
      })
      .from(protocolos)
      .where(eq(protocolos.destino, "acompanhamento"))
      .orderBy(protocolos.protocolo);
    const { edicoes, gabarito } = decidirEdicoes(acompanhamento, dia, semente);
    await gravarEdicoes(tx, edicoes);
    return gabarito;
  });
}
