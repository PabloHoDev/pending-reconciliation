import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  INICIOS_PERIGOSOS,
  letraDaColuna,
  neutralizar,
  nomeDaAba,
  paraCsv,
  paraXlsx,
  type Planilha,
} from "./exportacao.ts";

/** O CSV como texto, depois de conferir o BOM de UTF-8 nos três primeiros bytes. */
function csvComoTexto(bytes: Uint8Array): string {
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  return strFromU8(bytes).replace(/^\uFEFF/, "");
}

const PERIGOSOS: [string, string][] = [
  ["igual", '=HYPERLINK("http://exemplo.invalid","clique")'],
  ["mais", "+1+cmd|' /C calc'!A0"],
  ["menos", "-2+3"],
  ["arroba", "@SUM(A1:A2)"],
  ["tabulação", "\t=1+1"],
  ["retorno de carro", "\r=1+1"],
];

describe("ADR-0004, item 3: exportação sem fórmula de visitante", () => {
  it("cobre os seis inícios perigosos", () => {
    expect(PERIGOSOS.map(([, t]) => t[0])).toEqual([...INICIOS_PERIGOSOS]);
  });

  it.each(PERIGOSOS)("neutraliza o texto que começa com %s", (_, texto) => {
    expect(neutralizar(texto)).toBe(`'${texto}`);
  });

  it("deixa como está o texto comum, inclusive com o caractere no meio", () => {
    for (const texto of ["TRANSLUZ CARGAS LTDA", "Ligou dia 5 = ok", "a-b", "e-mail@ok", ""]) {
      expect(neutralizar(texto)).toBe(texto);
    }
  });

  it.each(PERIGOSOS)("no CSV, o texto que começa com %s sai com apóstrofo", (_, texto) => {
    const csv = strFromU8(paraCsv({ nome: "x", colunas: ["obs"], linhas: [[texto]] }));
    const [, linha] = csv.replace(/^\uFEFF/, "").split("\r\n");
    const campo = linha!.startsWith('"') ? linha!.slice(1) : linha!;
    expect(campo.startsWith("'")).toBe(true);
  });

  it.each(PERIGOSOS)(
    "no .xlsx, o texto que começa com %s vira célula de texto, nunca fórmula",
    (_, texto) => {
      const arquivos = unzipSync(paraXlsx([{ nome: "Aba", colunas: ["obs"], linhas: [[texto]] }]));
      const folha = strFromU8(arquivos["xl/worksheets/sheet1.xml"]!);
      expect(folha).not.toMatch(/<f[ >]/);
      expect(folha).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">\'');
    },
  );

  it("números entram como número, e o negativo do motor não ganha apóstrofo", () => {
    const planilha: Planilha = { nome: "N", colunas: ["valor"], linhas: [[-12.5], [3]] };
    const folha = strFromU8(unzipSync(paraXlsx([planilha]))["xl/worksheets/sheet1.xml"]!);
    expect(folha).toContain('<c r="A2"><v>-12.5</v></c>');
    expect(csvComoTexto(paraCsv(planilha))).toBe("valor\r\n-12,5\r\n3\r\n");
  });
});

describe("formato dos arquivos", () => {
  it("CSV: ponto e vírgula, aspas quando precisa, vazio para nulo", () => {
    const csv = csvComoTexto(
      paraCsv({
        nome: "x",
        colunas: ["a", "b", "c"],
        linhas: [['diz "oi"; tchau', null, "linha\nnova"]],
      }),
    );
    expect(csv).toBe('a;b;c\r\n"diz ""oi""; tchau";;"linha\nnova"\r\n');
  });

  it("XLSX: escapa o XML e tira caractere de controle inválido", () => {
    const folha = strFromU8(
      unzipSync(paraXlsx([{ nome: "A", colunas: ["x"], linhas: [["<b>&\u0001"]] }]))[
        "xl/worksheets/sheet1.xml"
      ]!,
    );
    expect(folha).toContain("&lt;b&gt;&amp;</t>");
  });

  it("XLSX: uma aba por planilha, com os nomes que o Excel aceita", () => {
    const arquivos = unzipSync(
      paraXlsx([
        { nome: "Novos", colunas: ["a"], linhas: [] },
        { nome: "Quebras: regra/[RN-08]", colunas: ["a"], linhas: [] },
      ]),
    );
    expect(Object.keys(arquivos)).toEqual(
      expect.arrayContaining([
        "xl/worksheets/sheet1.xml",
        "xl/worksheets/sheet2.xml",
        "xl/workbook.xml",
      ]),
    );
    expect(strFromU8(arquivos["xl/workbook.xml"]!)).toContain('name="Quebras  regra  RN-08"');
  });

  it("nome de aba: corta em 31 e não repete", () => {
    const usados = new Set<string>();
    expect(nomeDaAba("x".repeat(40), usados)).toHaveLength(31);
    expect(nomeDaAba("Resumo", usados)).toBe("Resumo");
    expect(nomeDaAba("resumo", usados)).toBe("resumo (2)");
  });

  it("letra da coluna", () => {
    expect([0, 25, 26, 51, 701, 702].map(letraDaColuna)).toEqual([
      "A",
      "Z",
      "AA",
      "AZ",
      "ZZ",
      "AAA",
    ]);
  });
});
