import { describe, expect, it } from "vitest";
import { lerCsv } from "./csv.testutil.ts";
import { iniciarErp } from "./erp.ts";
import {
  COLUNAS_EXR,
  criarExportador,
  formatarData,
  formatarValor,
  nomeDoArquivo,
  paraCsv,
  type LinhaExr,
} from "./extrato.ts";
import { gerarMundo } from "./mundo.ts";

describe("formato brasileiro", () => {
  it.each([
    [5, "0,05"],
    [123456, "1.234,56"],
    [100000000, "1.000.000,00"],
    [-2550, "-25,50"],
  ])("%d centavos → %s", (centavos, texto) => {
    expect(formatarValor(centavos)).toBe(texto);
  });

  it("data em dd/mm/aaaa e nome do arquivo do dia", () => {
    expect(formatarData("2026-02-03")).toBe("03/02/2026");
    expect(nomeDoArquivo("2026-02-03")).toBe("EXR_20260203.csv");
  });
});

describe("colunas", () => {
  it("são 27, sem repetir, e o código do parceiro não vem no arquivo", () => {
    expect(COLUNAS_EXR).toHaveLength(27);
    expect(new Set(COLUNAS_EXR).size).toBe(27);
    expect(COLUNAS_EXR.slice(0, 7)).toEqual([
      "PROTOCOLO",
      "PARCEIRO",
      "AREA",
      "STATUS",
      "VALOR",
      "DATA_DEPOSITO",
      "DATA_ENTRADA",
    ]);
    expect(COLUNAS_EXR.some((c) => c.includes("COD_PARCEIRO"))).toBe(false);
  });
});

describe("CSV", () => {
  const linha = (observacao: string): LinhaExr =>
    ({
      ...Object.fromEntries(COLUNAS_EXR.map((c) => [c, c.toLowerCase()])),
      OBSERVACAO: observacao,
    }) as LinhaExr;

  it("usa ; e \\r\\n, com cabeçalho, e só põe aspas onde precisa", () => {
    const csv = paraCsv([
      { linha: linha("simples"), parceiro: "P1" },
      { linha: linha('com ; e "aspas"'), parceiro: "P2" },
    ]);
    expect(csv.split("\r\n")[0]).toBe(COLUNAS_EXR.join(";"));
    expect(csv).toContain(';"com ; e ""aspas"""\r\n');
    expect(csv).not.toContain('"simples"');
    const lido = lerCsv(csv);
    expect(lido).toHaveLength(3);
    expect(lido[2]!.at(-1)).toBe('com ; e "aspas"');
  });
});

describe("exportador", () => {
  const mundo = gerarMundo(42);
  const erp = iniciarErp(mundo, "2026-01-05");
  const exportar = criarExportador(mundo);
  const linhas = exportar(erp);

  it("uma linha por repasse, com os campos do ERP no formato do arquivo", () => {
    expect(linhas).toHaveLength(erp.repasses.size);
    const [primeiro] = erp.repasses.values();
    const { linha, parceiro } = linhas[0]!;
    expect(parceiro).toBe(primeiro!.parceiro);
    expect(linha.PROTOCOLO).toBe(primeiro!.protocolo);
    expect(linha.PARCEIRO).toBe(primeiro!.nomeDigitado);
    expect(linha.VALOR).toBe(formatarValor(primeiro!.valorCentavos));
    expect(linha.DATA_EXTRATO).toBe(formatarData(erp.dia));
  }, 30_000);

  it("o ruído de um repasse é o mesmo a cada exportação", () => {
    const deNovo = exportar(erp);
    expect(deNovo[100]).toEqual(linhas[100]);
  });

  it("o código de rastreio antigo só aparece em depósito de 2024-2025 (RN-02)", () => {
    const comCodigo = linhas.filter((l) => l.linha.COD_RASTREIO_ANTIGO !== "");
    expect(comCodigo.length).toBeGreaterThan(0);
    for (const { linha } of comCodigo) expect(linha.DATA_DEPOSITO.slice(6) < "2026").toBe(true);
  });
});
