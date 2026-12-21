import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { implantarCrp, type DiaSimulado } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ConflitoDeVersao,
  gravar,
  MAXIMO_DE_TENTATIVAS,
  PAPEL_DO_MOTOR,
  simular,
  type EntradaDaExecucao,
} from "./execucao.ts";
import type { Mudanca } from "./estados.ts";

/**
 * ADR-0009: uma edição das equipes no meio da gravação não derruba o dia. O PGlite tem uma conexão só, então a edição
 * "de outra conexão" é simulada dentro da transação do motor, como o READ COMMITTED a mostraria:
 * - depois da leitura da CRP: a edição confirmada no meio da tentativa, que faz o `UPDATE` do motor não achar a versão;
 * - antes da leitura da tentativa seguinte: a mesma edição, já confirmada, que a releitura enxerga.
 */
const TIMEOUT_MS = 240_000;
const OBSERVACAO = "Equipe ligou para o parceiro durante a gravação";

let conexao: ConexaoPGlite;
let dia: DiaSimulado;
let alvo: Mudanca;
let versaoAntes: number;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

/** A edição da equipe, como `orv_web` (RN-09: só os campos dela), com o controle otimista da aplicação. */
async function editarComoEquipe(tx: Parameters<NonNullable<EntradaDaExecucao["aoLerCrp"]>>[0]) {
  await tx.execute(sql.raw("set local role orv_web"));
  await tx.execute(sql`select set_config('orv.usuario', 'persona de teste', true)`);
  const { rows } = await tx.execute(sql`
    update crp.protocolos set obs_hub = ${OBSERVACAO}
    where protocolo = ${alvo.protocolo} and versao = ${versaoAntes}
    returning protocolo`);
  await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
  expect(rows).toHaveLength(1);
}

const entrada = (aoLerCrp: NonNullable<EntradaDaExecucao["aoLerCrp"]>): EntradaDaExecucao => ({
  dia: dia.dia,
  arquivo: dia.arquivo,
  texto: dia.csv,
  aoLerCrp,
});

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(1);
  await implantarCrp(conexao.db, ref.legado);
  dia = ref.dias[0]!;
  // Um protocolo que o motor muda só em área ou status, e que segue no acompanhamento: a mudança não toca os campos
  // das equipes, então a edição dela e a do motor convivem.
  const { estados } = await simular(conexao.db, {
    dia: dia.dia,
    arquivo: dia.arquivo,
    texto: dia.csv,
  });
  alvo = estados!.mudancas.find(
    (m) =>
      m.campos.every((c) => c === "area" || c === "status") &&
      m.antes.destino === "acompanhamento" &&
      m.depois.destino === "acompanhamento",
  )!;
  expect(alvo).toBeDefined();
  [{ versao: versaoAntes }] = (await consultar<{ versao: number }>(
    "select versao::int as versao from crp.protocolos where protocolo = $1",
    [alvo.protocolo],
  )) as [{ versao: number }];
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("ADR-0009: gravação com edição das equipes no meio da execução (#90)", () => {
  it(
    `depois de ${MAXIMO_DE_TENTATIVAS} tentativas em conflito, termina com erro e não grava nada`,
    async () => {
      const protocolosAntes = await consultar("select count(*)::int as n from crp.protocolos");
      await expect(
        gravar(
          conexao.db,
          entrada(async (tx, momento) => {
            if (momento === "depois") await editarComoEquipe(tx);
          }),
        ),
      ).rejects.toThrow(ConflitoDeVersao);
      const [execucao] = await consultar<{
        situacao: string;
        tentativas: number;
        mensagem: string;
      }>(
        `select situacao::text, tentativas, mensagem from audit.execucoes
         where dia_negocio = $1 and modo = 'gravacao' order by iniciada_em desc limit 1`,
        [dia.dia],
      );
      expect(execucao).toMatchObject({ situacao: "erro", tentativas: MAXIMO_DE_TENTATIVAS });
      expect(execucao!.mensagem).toContain(`(${MAXIMO_DE_TENTATIVAS} tentativas)`);
      expect(await consultar("select count(*)::int as n from crp.protocolos")).toEqual(
        protocolosAntes,
      );
      expect(
        await consultar(
          "select obs_hub, versao::int as versao from crp.protocolos where protocolo = $1",
          [alvo.protocolo],
        ),
      ).toEqual([{ obs_hub: null, versao: versaoAntes }]);
    },
    TIMEOUT_MS,
  );

  it(
    "uma edição no meio da primeira tentativa: a segunda lê a CRP de novo e grava, sem perder a edição da equipe",
    async () => {
      const r = await gravar(
        conexao.db,
        entrada(async (tx, momento, tentativa) => {
          if ((momento === "depois" && tentativa === 1) || (momento === "antes" && tentativa > 1)) {
            await editarComoEquipe(tx);
          }
        }),
      );
      expect(r.situacao, r.mensagem ?? "").toBe("gravada");
      expect(r.tentativas).toBe(2);
      const [execucao] = await consultar<{ tentativas: number }>(
        "select tentativas from audit.execucoes where id = $1",
        [r.execucaoId],
      );
      expect(execucao!.tentativas).toBe(2);
      // A edição da equipe e a mudança do motor no mesmo protocolo: duas versões novas.
      expect(
        await consultar(
          `select obs_hub, area::text, status::text, versao::int as versao
           from crp.protocolos where protocolo = $1`,
          [alvo.protocolo],
        ),
      ).toEqual([
        {
          obs_hub: OBSERVACAO,
          area: alvo.depois.area,
          status: alvo.depois.status,
          versao: versaoAntes + 2,
        },
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "sem edição no meio, a gravação faz uma tentativa só",
    async () => {
      const [{ tentativas }] = (await consultar<{ tentativas: number }>(
        `select min(tentativas) as tentativas from audit.execucoes where modo = 'simulacao'`,
      )) as [{ tentativas: number }];
      expect(tentativas).toBe(1);
    },
    TIMEOUT_MS,
  );
});
