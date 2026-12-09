import { describe, expect, it } from "vitest";
import { CsvInvalido, lerCsv } from "./csv.ts";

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
});
