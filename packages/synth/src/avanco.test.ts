import { mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@orvalia/db";
import { eq } from "drizzle-orm";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AvancoRecusado, avancarSynth, type ResumoAvanco } from "./avanco.ts";
import { executarSynth } from "./executar.ts";
import type { Gabarito } from "./gabarito.ts";

const TIMEOUT_MS = 240_000;

let conexao: ConexaoPGlite;
let avancada: string;
let continua: string;

/** Hash de cada tabela do `erp`, para comparar o banco inteiro de uma vez. */
async function estadoDoErp(): Promise<Record<string, string>> {
  const hash = async (tabela: string, ordem: string) =>
    (
      await conexao.client.query<{ h: string }>(
        `select md5(coalesce(string_agg(t::text, '|' order by ${ordem}), '')) as h from ${tabela} t`,
      )
    ).rows[0]!.h;
  return {
    calendario: await hash("erp.calendario", "id"),
    parceiros: await hash("erp.parceiros", "codigo"),
    repasses: await hash("erp.repasses", "protocolo"),
    defeitos: await hash("erp.defeitos_programados", "dia"),
    gabaritos: await hash("erp.gabaritos", "dia"),
  };
}

async function arquivos(pasta: string): Promise<Record<string, string>> {
  const saida: Record<string, string> = {};
  for (const sub of ["extratos", "gabaritos"]) {
    for (const nome of await readdir(join(pasta, sub))) {
      saida[`${sub}/${nome}`] = await readFile(join(pasta, sub, nome), "utf8");
    }
  }
  return saida;
}

async function diaDoCalendario(): Promise<string | undefined> {
  return (await conexao.db.select().from(schema.calendario))[0]?.diaNegocioAtual;
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  avancada = await mkdtemp(join(tmpdir(), "orv-avanco-"));
  continua = await mkdtemp(join(tmpdir(), "orv-continua-"));
}, TIMEOUT_MS);

afterAll(async () => {
  await conexao?.fechar();
  for (const pasta of [avancada, continua])
    if (pasta) await rm(pasta, { recursive: true, force: true });
});

// Semente 42: 29/01/2026 é o extrato velho do mês, que repete o arquivo de 28/01.
describe("npm run synth -- --advance (#52)", () => {
  it("recusa avançar um banco sem ERP simulado", async () => {
    await expect(avancarSynth(conexao.db, avancada)).rejects.toThrow(AvancoRecusado);
  });

  it(
    "recusa o dia de extrato velho sem o arquivo anterior, e não muda nada",
    async () => {
      await executarSynth(
        { inicio: "2026-01-27", dias: 2, semente: 42, saida: avancada },
        conexao.db,
      );
      const antes = await estadoDoErp();
      const arquivo = join(avancada, "extratos", "EXR_20260128.csv");
      await rename(arquivo, `${arquivo}.fora`);
      try {
        await expect(avancarSynth(conexao.db, avancada)).rejects.toThrow(/EXR_20260128\.csv/);
      } finally {
        await rename(`${arquivo}.fora`, arquivo);
      }
      expect(await estadoDoErp()).toEqual(antes);
      expect(await diaDoCalendario()).toBe("2026-01-28");
    },
    TIMEOUT_MS,
  );

  it(
    "avançar dia a dia pelo banco dá o mesmo que a simulação contínua: extratos, gabaritos e erp.*",
    async () => {
      const resumos: ResumoAvanco[] = [];
      resumos.push(await avancarSynth(conexao.db, avancada));
      resumos.push(await avancarSynth(conexao.db, avancada));
      expect(resumos.map((r) => [r.dia, r.trava])).toEqual([
        ["2026-01-29", "extrato_velho"],
        ["2026-01-30", null],
      ]);
      const peloBanco = { estado: await estadoDoErp(), arquivos: await arquivos(avancada) };

      await executarSynth(
        { inicio: "2026-01-27", dias: 4, semente: 42, saida: continua },
        conexao.db,
      );
      const continuo = { estado: await estadoDoErp(), arquivos: await arquivos(continua) };

      expect(Object.keys(peloBanco.arquivos)).toHaveLength(8);
      expect(peloBanco.arquivos).toEqual(continuo.arquivos);
      expect(peloBanco.estado).toEqual(continuo.estado);

      // O extrato velho é o arquivo de 28/01, e o dia seguinte já conta o que a CRP conhece (RN-01, item 5).
      expect(peloBanco.arquivos["extratos/EXR_20260129.csv"]).toBe(
        peloBanco.arquivos["extratos/EXR_20260128.csv"],
      );
      const gabarito = JSON.parse(peloBanco.arquivos["gabaritos/GAB_20260130.json"]!) as Gabarito;
      expect(gabarito.funil.ja_acompanhado).toBeGreaterThan(0);
      expect(gabarito.novos.length).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    "o defeito que o operador programou vale no lugar do sorteio da semente (#133)",
    async () => {
      // O banco está em 30/01 (teste anterior). 02/02 seria um dia comum pela semente 42.
      expect(await diaDoCalendario()).toBe("2026-01-30");
      await conexao.db
        .insert(schema.defeitosProgramados)
        .values({ dia: "2026-02-02", defeito: "extrato_filtrado" });

      const resumo = await avancarSynth(conexao.db, avancada);
      expect([resumo.dia, resumo.trava]).toEqual(["2026-02-02", "extrato_filtrado"]);
      const gabarito = JSON.parse(
        await readFile(join(avancada, "gabaritos", "GAB_20260202.json"), "utf8"),
      ) as Gabarito;
      expect(gabarito.trava).toBe("extrato_filtrado");
      expect(gabarito.novos).toEqual([]);

      const programados = await conexao.db
        .select()
        .from(schema.defeitosProgramados)
        .where(eq(schema.defeitosProgramados.dia, "2026-02-02"));
      expect(programados).toEqual([{ dia: "2026-02-02", defeito: "extrato_filtrado" }]);
    },
    TIMEOUT_MS,
  );
});
