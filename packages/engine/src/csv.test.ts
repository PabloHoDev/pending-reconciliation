import { describe, expect, it } from "vitest";
import { CsvInvalido, lerCsv, lerCsvComLinhas } from "./csv.ts";

describe("lerCsv", () => {
  it("separa por ; e aceita \\r\\n ou \\n, com ou sem quebra no fim", () => {
    expect(lerCsv("a;b\r\n1;2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(lerCsv("a;b\n1;2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("mantém campos vazios", () => {
    expect(lerCsv(";;x;\r\n")).toEqual([["", "", "x", ""]]);
  });

  it("ignora o BOM do começo", () => {
    expect(lerCsv("﻿PROTOCOLO;AREA\r\n")).toEqual([["PROTOCOLO", "AREA"]]);
  });

  it("lê aspas com ; e aspas escapadas dentro", () => {
    expect(lerCsv('1;"com ; e ""aspas""";fim\r\n')).toEqual([["1", 'com ; e "aspas"', "fim"]]);
  });

  it("junta um campo entre aspas que atravessa a quebra de linha", () => {
    expect(lerCsv('1;"linha um\r\nlinha dois";3\r\n4;5;6\r\n')).toEqual([
      ["1", "linha um\nlinha dois", "3"],
      ["4", "5", "6"],
    ]);
  });

  it("recusa aspas sem fechar e texto depois de fechar as aspas", () => {
    expect(() => lerCsv('1;"aberta\r\n2;3\r\n')).toThrow(CsvInvalido);
    expect(() => lerCsv('1;"fechada"lixo;3\r\n')).toThrow(/linha 1/);
  });

  it("aspa no meio de um campo sem aspas é texto, e as linhas seguintes não mudam (#114)", () => {
    expect(lerCsv('A;B\n1;TUBO 5" POL\n2;X\n3;Y\n')).toEqual([
      ["A", "B"],
      ["1", 'TUBO 5" POL'],
      ["2", "X"],
      ["3", "Y"],
    ]);
    expect(lerCsv('1;5" e 7";2\r\n')).toEqual([["1", '5" e 7"', "2"]]);
  });

  it("ignora a linha em branco, no fim ou no meio, e conta quantas foram (#114)", () => {
    expect(lerCsvComLinhas("A;B\r\n1;X\r\n\r\n")).toEqual({
      registros: [
        ["A", "B"],
        ["1", "X"],
      ],
      linhas: [1, 2],
      emBranco: 1,
    });
    expect(lerCsvComLinhas("A;B\n1;X\n\n2;Y\n")).toEqual({
      registros: [
        ["A", "B"],
        ["1", "X"],
        ["2", "Y"],
      ],
      linhas: [1, 2, 4],
      emBranco: 1,
    });
  });

  it("a linha em branco dentro de um campo entre aspas é do campo", () => {
    expect(lerCsvComLinhas('1;"a\r\n\r\nb";2\r\n')).toEqual({
      registros: [["1", "a\n\nb", "2"]],
      linhas: [1],
      emBranco: 0,
    });
  });

  it("aponta a linha física do arquivo, depois de um campo com quebra de linha", () => {
    expect(lerCsvComLinhas('a;b\r\n1;"x\r\ny"\r\n2;3\r\n').linhas).toEqual([1, 2, 4]);
    expect(() => lerCsv('a;b\r\n1;"x\r\ny"lixo\r\n')).toThrow(
      /depois de fechar as aspas \(linha 3 /,
    );
    expect(() => lerCsv('a;b\r\n\r\n1;"aberta\r\n2;3\r\n')).toThrow(/sem fechar \(linha 3 /);
  });
});

/** Gerador semeado (mulberry32): o teste de propriedade é o mesmo em toda rodada. */
function sorteador(semente: number) {
  let estado = semente;
  const proximo = () => {
    estado = (estado + 0x6d2b79f5) | 0;
    let t = Math.imul(estado ^ (estado >>> 15), 1 | estado);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const inteiro = (min: number, max: number) => min + Math.floor(proximo() * (max - min + 1));
  return { proximo, inteiro };
}

/** Os caracteres que importam para o leitor, mais texto comum. */
const ALFABETO = ["a", "Z", "5", " ", "ç", ";", '"', "\n"];

/**
 * Escreve como o ERP. `aspasSoltas`: o campo só ganha aspas se tiver `;`, quebra de linha ou começar com aspa; a aspa
 * no meio de um campo sem aspas fica solta, como num `TUBO 5" POL` exportado sem cuidado.
 */
function escreverCsv(registros: string[][], fimDeLinha: string, aspasSoltas: boolean): string {
  const campo = (valor: string) => {
    const precisa = aspasSoltas ? /[;\n]|^"/.test(valor) : /[";\n]/.test(valor);
    return precisa ? `"${valor.replaceAll('"', '""')}"` : valor;
  };
  return registros.map((r) => r.map(campo).join(";") + fimDeLinha).join("");
}

describe("lerCsv(escreverCsv(x)) devolve x", () => {
  it.each([
    ["aspas só onde precisa", false],
    ["aspas soltas no meio do campo", true],
  ])("com %s, para campos com ;, aspas e quebra de linha", (_caso, aspasSoltas) => {
    const { proximo, inteiro } = sorteador(aspasSoltas ? 114 : 41);
    for (let caso = 0; caso < 500; caso++) {
      // Dois campos ou mais: um registro de um campo vazio é uma linha em branco, que o leitor ignora.
      const campos = inteiro(2, 5);
      const registros = Array.from({ length: inteiro(1, 6) }, () =>
        Array.from({ length: campos }, () =>
          Array.from(
            { length: inteiro(0, 6) },
            () => ALFABETO[inteiro(0, ALFABETO.length - 1)],
          ).join(""),
        ),
      );
      const fimDeLinha = proximo() < 0.5 ? "\r\n" : "\n";
      const texto = escreverCsv(registros, fimDeLinha, aspasSoltas);
      const lido = lerCsvComLinhas(texto);
      expect(lido.registros, JSON.stringify(texto)).toEqual(registros);
      expect(lido.emBranco).toBe(0);
      // A linha física de cada registro: 1 mais as quebras de linha de todos os anteriores.
      let linha = 1;
      const esperadas = registros.map((r) => {
        const inicio = linha;
        linha += 1 + r.join("").split("\n").length - 1;
        return inicio;
      });
      expect(lido.linhas).toEqual(esperadas);
    }
  });
});
