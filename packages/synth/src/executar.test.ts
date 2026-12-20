import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executarSynth, validarOpcoes, type OpcoesSynth, type ResumoSynth } from "./executar.ts";
import { centavosParaNumeric, numericParaCentavos, PAPEL_DO_SYNTH } from "./gravacao.ts";

const TIMEOUT_MS = 180_000;

let conexao: ConexaoPGlite;
let saida: string;
let opcoes: OpcoesSynth;
let resumo: ResumoSynth;

async function contagens() {
  const { client } = conexao;
  const contar = async (tabela: string) =>
    (await client.query<{ n: number }>(`select count(*)::int as n from ${tabela}`)).rows[0]!.n;
  return {
    repasses: await contar("erp.repasses"),
    parceiros: await contar("erp.parceiros"),
    gabaritos: await contar("erp.gabaritos"),
    defeitos: await contar("erp.defeitos_programados"),
    calendario: await contar("erp.calendario"),
  };
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  // Anota quem grava o calendário do ERP, para o teste do papel (o gatilho roda como quem fez o insert).
  await conexao.client.exec(`
    create table public.quem_gravou (usuario text not null);
    grant insert on public.quem_gravou to ${PAPEL_DO_SYNTH};
    create function public.anotar_quem_gravou() returns trigger language plpgsql as $$
      begin insert into public.quem_gravou values (current_user); return new; end $$;
    create trigger anotar after insert on erp.calendario
      for each row execute function public.anotar_quem_gravou();`);
  saida = await mkdtemp(join(tmpdir(), "orv-synth-"));
  // 21 a 23/01/2026: pega o extrato filtrado de 22/01 da semente 42.
  opcoes = { inicio: "2026-01-21", dias: 3, semente: 42, saida };
  resumo = await executarSynth(opcoes, conexao.db);
}, TIMEOUT_MS);

afterAll(async () => {
  await conexao?.fechar();
  if (saida) await rm(saida, { recursive: true, force: true });
});

describe("npm run synth", () => {
  it("grava um extrato e um gabarito por dia útil, e a carga inicial", async () => {
    expect(await readdir(join(saida, "extratos"))).toEqual([
      "EXR_20260121.csv",
      "EXR_20260122.csv",
      "EXR_20260123.csv",
    ]);
    expect(await readdir(join(saida, "gabaritos"))).toEqual([
      "GAB_20260121.json",
      "GAB_20260122.json",
      "GAB_20260123.json",
    ]);
    const carga = JSON.parse(await readFile(join(saida, "carga-inicial.json"), "utf8"));
    expect(carga.protocolos).toHaveLength(resumo.cargaInicial);
    expect(resumo.travas).toEqual([{ dia: "2026-01-22", defeito: "extrato_filtrado" }]);
  });

  it("grava o estado do ERP no schema erp", async () => {
    expect(await contagens()).toEqual({
      repasses: resumo.repassesNoErp,
      parceiros: 2020,
      gabaritos: 3,
      defeitos: 1,
      calendario: 1,
    });
    const [calendario] = await conexao.db.select().from(schema.calendario);
    expect(calendario).toMatchObject({
      semente: 42,
      inicio: "2026-01-21",
      diaNegocioAtual: "2026-01-23",
    });
  });

  it("o valor gravado é o mesmo do extrato do último dia", async () => {
    const csv = await readFile(join(saida, "extratos", "EXR_20260123.csv"), "utf8");
    const [, primeira] = csv.split("\r\n");
    const [protocolo, , , , valor] = primeira!.split(";");
    const { rows } = await conexao.client.query<{ valor: string }>(
      "select valor::text from erp.repasses where protocolo = $1",
      [protocolo],
    );
    // 1.234,56 no extrato é 1234.56 no banco.
    expect(rows).toEqual([{ valor: valor!.replaceAll(".", "").replace(",", ".") }]);
  });

  it("grava o ERP como orv_synth, sem deixar o papel ligado na conexão", async () => {
    const { rows } = await conexao.client.query<{ usuario: string }>(
      "select usuario from public.quem_gravou",
    );
    expect(rows.map((r) => r.usuario)).toEqual([PAPEL_DO_SYNTH]);
    const [u] = (await conexao.client.query<{ usuario: string }>("select current_user as usuario"))
      .rows;
    expect(u?.usuario).not.toBe(PAPEL_DO_SYNTH);
  });

  it(
    "rodar de novo com a mesma semente deixa o banco igual",
    async () => {
      const antes = await conexao.client.query(
        "select md5(string_agg(r::text, '' order by protocolo)) as h from erp.repasses r",
      );
      await executarSynth(opcoes, conexao.db);
      const depois = await conexao.client.query(
        "select md5(string_agg(r::text, '' order by protocolo)) as h from erp.repasses r",
      );
      expect(depois.rows).toEqual(antes.rows);
      expect((await contagens()).gabaritos).toBe(3);
    },
    TIMEOUT_MS,
  );
});

describe("opções", () => {
  const base: OpcoesSynth = { inicio: "2026-01-05", dias: 60, semente: 42, saida: "x" };

  it.each([
    [{ inicio: "2026-01-10" }, /--start/], // sábado
    [{ inicio: "05/01/2026" }, /--start/],
    [{ dias: 0 }, /--days/],
    [{ dias: 261 }, /--days/],
    [{ dias: 1.5 }, /--days/],
    [{ semente: -1 }, /--seed/],
    [{ semente: Number.NaN }, /--seed/],
  ])("recusa %j", (mudanca, erro) => {
    expect(() => validarOpcoes({ ...base, ...mudanca })).toThrow(erro);
  });

  it("aceita o exemplo do roteiro", () => {
    expect(() => validarOpcoes(base)).not.toThrow();
  });
});

describe("centavosParaNumeric", () => {
  it.each([
    [81240, "812.40"],
    [5, "0.05"],
    [100000000, "1000000.00"],
  ])("%d → %s", (centavos, texto) => {
    expect(centavosParaNumeric(centavos)).toBe(texto);
    expect(numericParaCentavos(texto)).toBe(centavos);
  });

  it("numericParaCentavos aceita uma casa decimal e recusa o que não é numeric", () => {
    expect(numericParaCentavos("812.4")).toBe(81240);
    expect(numericParaCentavos("-3")).toBe(-300);
    expect(() => numericParaCentavos("1,50")).toThrow(RangeError);
  });
});
