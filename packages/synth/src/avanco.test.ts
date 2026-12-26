import { mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schema } from "@orvalia/db";
import { eq } from "drizzle-orm";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AvancoRecusado,
  avancarSynth,
  exportarExtratoEntregue,
  type ResumoAvanco,
} from "./avanco.ts";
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
    entregue: await hash("erp.extrato_entregue", "id"),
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
    await expect(exportarExtratoEntregue(conexao.db, avancada)).rejects.toThrow(
      /ainda não entregou nenhum extrato/,
    );
  });

  it(
    "recusa o dia de extrato velho sem o extrato anterior no banco, e não muda nada",
    async () => {
      await executarSynth(
        { inicio: "2026-01-27", dias: 2, semente: 42, saida: avancada },
        conexao.db,
      );
      // A simulação deixa o último extrato na caixa de saída do ERP (#139).
      const [entregue] = await conexao.db.select().from(schema.extratoEntregue);
      expect([entregue?.dia, entregue?.arquivo]).toEqual(["2026-01-28", "EXR_20260128.csv"]);
      expect(entregue?.csv).toBe(
        await readFile(join(avancada, "extratos", "EXR_20260128.csv"), "utf8"),
      );

      await conexao.db.delete(schema.extratoEntregue);
      const antes = await estadoDoErp();
      try {
        await expect(avancarSynth(conexao.db, avancada)).rejects.toThrow(
          /extrato de 2026-01-28 não está em erp\.extrato_entregue/,
        );
        expect(await estadoDoErp()).toEqual(antes);
        expect(await diaDoCalendario()).toBe("2026-01-28");
      } finally {
        await conexao.db.insert(schema.extratoEntregue).values(entregue!);
      }
    },
    TIMEOUT_MS,
  );

  it(
    "avançar dia a dia pelo banco dá o mesmo que a simulação contínua: extratos, gabaritos e erp.*",
    async () => {
      const resumos: ResumoAvanco[] = [];
      // O extrato velho sai do banco, não da pasta: no ar, o disco de uma rodada não chega à seguinte (#139).
      const anterior = join(avancada, "extratos", "EXR_20260128.csv");
      await rename(anterior, `${anterior}.fora`);
      try {
        resumos.push(await avancarSynth(conexao.db, avancada));
      } finally {
        await rename(`${anterior}.fora`, anterior);
      }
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

  it(
    "--exportar escreve o último extrato entregue, como o avanço o escreveu, para o motor (#139)",
    async () => {
      const pasta = await mkdtemp(join(tmpdir(), "orv-exportar-"));
      try {
        const r = await exportarExtratoEntregue(conexao.db, pasta);
        expect([r.dia, r.arquivo]).toEqual(["2026-02-02", "EXR_20260202.csv"]);
        expect(r.caminho).toBe(join(pasta, "extratos", "EXR_20260202.csv"));
        expect(await readFile(r.caminho, "utf8")).toBe(
          await readFile(join(avancada, "extratos", "EXR_20260202.csv"), "utf8"),
        );
      } finally {
        await rm(pasta, { recursive: true, force: true });
      }
    },
    TIMEOUT_MS,
  );
});
