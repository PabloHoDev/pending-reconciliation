import { strToU8, zipSync } from "fflate";

/**
 * A exportação única da aplicação (ADR-0004, item 3): toda planilha e todo CSV que saem daqui passam pela mesma
 * neutralização de fórmulas. Um texto vindo de visitante (a observação de uma equipe, o nome de um parceiro) que comece
 * com `=`, `+`, `-`, `@`, tabulação ou retorno de carro seria lido como fórmula pelo Excel ou pelo LibreOffice
 * (_CSV/formula injection_). Por isso ele ganha um apóstrofo na frente, e no `.xlsx` toda célula de texto é gravada
 * como texto (`inlineStr`), nunca como fórmula. Números entram como números: são do motor, não de visitante.
 */

export type Celula = string | number | null;

export interface Planilha {
  nome: string;
  colunas: readonly string[];
  linhas: readonly (readonly Celula[])[];
}

/** Os caracteres que, no começo de uma célula, fazem a planilha tratar o texto como fórmula. */
export const INICIOS_PERIGOSOS = ["=", "+", "-", "@", "\t", "\r"] as const;

/** Prefixa com apóstrofo o texto que a planilha leria como fórmula. */
export function neutralizar(texto: string): string {
  return INICIOS_PERIGOSOS.some((c) => texto.startsWith(c)) ? `'${texto}` : texto;
}

// ---------------------------------------------------------------------------------------------------------------
// CSV

/** Separador do Excel em português: a vírgula é o separador decimal. */
const SEPARADOR = ";";

function numeroNoCsv(n: number): string {
  return Number.isFinite(n) ? String(n).replace(".", ",") : "";
}

function campoDoCsv(celula: Celula): string {
  if (celula === null) return "";
  if (typeof celula === "number") return numeroNoCsv(celula);
  const texto = neutralizar(celula);
  return /[";\n\r]/.test(texto) ? `"${texto.replaceAll('"', '""')}"` : texto;
}

/** CSV em UTF-8 com BOM (o Excel reconhece os acentos), separado por ponto e vírgula, linhas com CRLF. */
export function paraCsv(planilha: Planilha): Uint8Array {
  const linhas = [planilha.colunas, ...planilha.linhas].map((l) =>
    l.map(campoDoCsv).join(SEPARADOR),
  );
  return strToU8(`\uFEFF${linhas.join("\r\n")}\r\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// XLSX (SpreadsheetML mínimo, sem estilos nem fórmulas)

/** Caracteres de controle que o XML 1.0 não aceita; tabulação, quebra de linha e retorno de carro ficam. */
// eslint-disable-next-line no-control-regex
const CONTROLE_INVALIDO = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function xml(texto: string): string {
  return texto
    .replace(CONTROLE_INVALIDO, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Coluna 0 → `A`, 25 → `Z`, 26 → `AA`. */
export function letraDaColuna(indice: number): string {
  let n = indice + 1;
  let letras = "";
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

function celulaXml(celula: Celula, ref: string): string {
  if (celula === null) return "";
  if (typeof celula === "number") {
    return Number.isFinite(celula) ? `<c r="${ref}"><v>${celula}</v></c>` : "";
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(neutralizar(celula))}</t></is></c>`;
}

function folhaXml(planilha: Planilha): string {
  const linhas = [planilha.colunas, ...planilha.linhas]
    .map((linha, i) => {
      const r = i + 1;
      const celulas = linha.map((c, j) => celulaXml(c, `${letraDaColuna(j)}${r}`)).join("");
      return `<row r="${r}">${celulas}</row>`;
    })
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<sheetData>${linhas}</sheetData></worksheet>`
  );
}

/** O nome de uma aba no Excel: até 31 caracteres, sem `[]:*?/\`, e sem repetir. */
export function nomeDaAba(nome: string, usados: Set<string>): string {
  const base =
    nome
      .replace(/[[\]:*?/\\]/g, " ")
      .trim()
      .slice(0, 31) || "Planilha";
  let candidato = base;
  for (let n = 2; usados.has(candidato.toLowerCase()); n++) {
    const sufixo = ` (${n})`;
    candidato = `${base.slice(0, 31 - sufixo.length)}${sufixo}`;
  }
  usados.add(candidato.toLowerCase());
  return candidato;
}

/** Uma pasta de trabalho `.xlsx` com uma aba por planilha. */
export function paraXlsx(planilhas: readonly Planilha[]): Uint8Array {
  if (planilhas.length === 0)
    throw new RangeError("A pasta de trabalho precisa de ao menos uma planilha");
  const usados = new Set<string>();
  const nomes = planilhas.map((p) => nomeDaAba(p.nome, usados));
  const arquivos: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        planilhas
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join("") +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
        nomes
          .map((nome, i) => `<sheet name="${xml(nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join("") +
        `</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        planilhas
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join("") +
        `</Relationships>`,
    ),
  };
  planilhas.forEach((p, i) => {
    arquivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(folhaXml(p));
  });
  return zipSync(arquivos, { level: 6 });
}
