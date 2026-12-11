import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { criarSimulacao, gerarMundo, implantarCrp, type DiaSimulado } from "@orvalia/synth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { simular, type ResultadoDaExecucao } from "./execucao.ts";
import { VERSAO_REGRAS } from "./versao.ts";

const TIMEOUT_MS = 240_000;

let conexao: ConexaoPGlite;
let dia: DiaSimulado;
let parceiro: string;
let resultado: ResultadoDaExecucao;
let protocolosNaCrp: number;

const consultar = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(sql, params)).rows;
const contar = async (sql: string, params: unknown[] = []) =>
  (await consultar<{ n: number }>(`select count(*)::int as n from ${sql}`, params))[0]?.n;

/** Extrato pequeno, com as colunas que o motor exige, para as travas e a limpeza. */
function extrato(dataExtrato: string, linhas = 3): string {
  const cabecalho = "PROTOCOLO;PARCEIRO;AREA;STATUS;VALOR;DATA_DEPOSITO;DATA_ENTRADA;DATA_EXTRATO";
  const corpo = Array.from({ length: linhas }, (_, i) =>
    [
      `RP-2026-9${String(i).padStart(6, "0")}`,
      parceiro,
      "TRIAGEM_FINANCEIRA",
      "ABERTO",
      "812,40",
      "03/01/2026",
      "05/01/2026",
      dataExtrato,
    ].join(";"),
  );
  return [cabecalho, ...corpo, ""].join("\r\n");
}
const br = (iso: string) => iso.split("-").reverse().join("/");

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const mundo = gerarMundo(42);
  const sim = criarSimulacao(mundo, "2026-01-05");
  // A implantação usa o ERP antes do primeiro dia: o mesmo estado que o gabarito toma como já conhecido.
  const carga = sim.cargaInicial.map((p) => sim.erp.repasses.get(p)!);
  await implantarCrp(conexao.db, { mundo, dia: "2026-01-02", carga });
  parceiro = mundo.carteira[0]!.nome;
  protocolosNaCrp = (await contar("crp.protocolos"))!;
  dia = sim.avancar();
  resultado = await simular(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("simular, no primeiro dia depois da implantação (semente 42)", () => {
  it("termina simulada, com o sha256, as versões e o tempo de cada etapa", async () => {
    expect(resultado.situacao).toBe("simulada");
    const [e] = await consultar<Record<string, unknown>>(
      "select * from audit.execucoes where id = $1",
      [resultado.execucaoId],
    );
    expect(e).toMatchObject({
      modo: "simulacao",
      situacao: "simulada",
      codigo_saida: 0,
      linhas_extrato: dia.gabarito.linhas,
      versao_regras: VERSAO_REGRAS,
    });
    expect(e?.["extrato_sha256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(e?.["tempos_ms"] as object)).toEqual(
      expect.arrayContaining(["raw", "staging", "funil", "gravacao", "limpeza"]),
    );
  });

  it("carrega o extrato inteiro em raw e em staging", async () => {
    expect(await contar("raw.extrato_linhas")).toBe(dia.gabarito.linhas);
    expect(await contar("staging.extrato")).toBe(dia.gabarito.linhas);
  });

  it("RN-08: grava em staging.problemas os defeitos de linha do dia", async () => {
    const defeitosNoContrato = dia.gabarito.defeitos.filter((d) => d.defeito !== "ano_futuro");
    expect(await contar("staging.problemas")).toBe(defeitosNoContrato.length);
  });

  it("RN-01: a contagem do funil gravada bate com o gabarito", async () => {
    const linhas = await consultar<{ resultado: string; linhas: number }>(
      "select resultado::text, linhas from audit.funil where execucao_id = $1",
      [resultado.execucaoId],
    );
    const gravado = Object.fromEntries(linhas.map((l) => [l.resultado, l.linhas]));
    const { protocolo_invalido, ...resto } = gravado;
    expect(protocolo_invalido).toBe(0);
    expect(resto).toEqual(dia.gabarito.funil);
  });

  it("RN-01: o resultado de cada linha aponta os protocolos novos do gabarito", async () => {
    const novos = await consultar<{ protocolo: string }>(
      `select protocolo from audit.funil_linhas where execucao_id = $1 and resultado = 'novo'
       order by linha`,
      [resultado.execucaoId],
    );
    expect(await contar("audit.funil_linhas")).toBe(dia.gabarito.linhas);
    expect(novos.map((n) => n.protocolo)).toEqual(dia.gabarito.novos);
  });

  it("simulação não mexe na CRP", async () => {
    expect(await contar("crp.protocolos")).toBe(protocolosNaCrp);
  });
});

describe("travas da seção 4", () => {
  it(
    "recusa o extrato de outro dia, mas guarda o raw para conferência",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: extrato("05/01/2026"),
        minimoDeLinhas: 1,
      });
      expect(r).toMatchObject({ situacao: "recusada", funil: null });
      expect(r.mensagem).toMatch(/do dia 2026-01-05, não de 2026-01-06/);
      expect(
        await contar(
          "raw.extratos x join staging.extrato s on s.extrato_id = x.id where x.execucao_id = $1",
          [r.execucaoId],
        ),
      ).toBe(0);
      expect(await contar("raw.extratos where execucao_id = $1", [r.execucaoId])).toBe(1);
      expect(await contar("audit.funil where execucao_id = $1", [r.execucaoId])).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "recusa o extrato filtrado, com menos linhas que o mínimo",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: extrato("06/01/2026"),
      });
      expect(r.situacao).toBe("recusada");
      expect(r.mensagem).toMatch(/3 linhas, abaixo do mínimo de 20000/);
      const [e] = await consultar("select codigo_saida from audit.execucoes where id = $1", [
        r.execucaoId,
      ]);
      expect(e).toEqual({ codigo_saida: 2 });
    },
    TIMEOUT_MS,
  );

  it(
    "recusa o arquivo que nem é CSV, sem raw",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: 'PROTOCOLO;"sem fechar\r\n',
      });
      expect(r.situacao).toBe("recusada");
      expect(await contar("raw.extratos where execucao_id = $1", [r.execucaoId])).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "recusa quando a CRP ainda não foi implantada",
    async () => {
      const vazio = await criarBancoDeTeste();
      try {
        const r = await simular(vazio.db, {
          dia: "2026-01-06",
          arquivo: "EXR_20260106.csv",
          texto: extrato("06/01/2026"),
          minimoDeLinhas: 1,
        });
        expect(r.situacao).toBe("recusada");
        expect(r.mensagem).toMatch(/npm run implantar/);
      } finally {
        await vazio.fechar();
      }
    },
    TIMEOUT_MS,
  );
});

describe("janela de 7 dias", () => {
  it(
    "guarda raw, staging e funil_linhas só dos últimos 7 dias; execuções e funil ficam",
    async () => {
      const dias = [
        "2026-01-06",
        "2026-01-07",
        "2026-01-08",
        "2026-01-09",
        "2026-01-12",
        "2026-01-13",
        "2026-01-14",
      ];
      for (const d of dias) {
        const r = await simular(conexao.db, {
          dia: d,
          arquivo: `EXR_${d.replaceAll("-", "")}.csv`,
          texto: extrato(br(d)),
          minimoDeLinhas: 1,
        });
        expect(r.situacao, d).toBe("simulada");
      }
      const diasNoRaw = await consultar<{ dia: string }>(
        "select distinct dia_negocio::text as dia from raw.extratos order by 1",
      );
      expect(diasNoRaw.map((d) => d.dia)).toEqual(dias);
      expect(
        await contar(
          "staging.extrato s join raw.extratos x on x.id = s.extrato_id where x.dia_negocio = '2026-01-05'",
        ),
      ).toBe(0);
      expect(
        await contar(
          "audit.funil_linhas f join audit.execucoes e on e.id = f.execucao_id where e.dia_negocio = '2026-01-05'",
        ),
      ).toBe(0);
      expect(await contar("audit.funil where execucao_id = $1", [resultado.execucaoId])).toBe(11);
      expect(await contar("audit.execucoes where dia_negocio = '2026-01-05'")).toBe(1);
    },
    TIMEOUT_MS,
  );
});
