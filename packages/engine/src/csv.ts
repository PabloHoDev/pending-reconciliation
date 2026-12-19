/**
 * Leitor do CSV do ERP: separador `;`, aspas com `""` escapado, linhas `\r\n` ou `\n`, BOM opcional no começo.
 *
 * O extrato tem ~40 mil linhas e ~10 MB. A maioria das linhas não tem aspas, então cada linha é quebrada com
 * `split`; só as que têm aspas passam pela máquina de estados, caractere a caractere. É ela, e não a contagem das
 * aspas da linha, que decide se um campo entre aspas continua na linha seguinte (#114).
 *
 * Regras de leitura:
 * - Aspas só abrem um campo no começo dele. Uma aspa no meio de um campo sem aspas (`TUBO 5" POL`) é texto: o valor
 *   não é ambíguo e a linha segue como veio, sem problema.
 * - Linha física vazia fora de um campo entre aspas é ignorada e contada em `emBranco`. Uma linha vazia não tem
 *   registro: lida, viraria um registro de um campo só e pararia o extrato inteiro.
 * - Campo entre aspas sem fechar até o fim do arquivo, ou texto depois de fechar as aspas, recusam o arquivo, com a
 *   linha física onde aconteceu: não há como saber onde o campo termina.
 */
export class CsvInvalido extends Error {
  readonly linha: number;

  constructor(mensagem: string, linha: number) {
    super(`${mensagem} (linha ${linha} do arquivo)`);
    this.name = "CsvInvalido";
    this.linha = linha;
  }
}

export interface LeituraCsv {
  registros: string[][];
  /** Linha física do arquivo (contando de 1, com o cabeçalho) em que cada registro começa. */
  linhas: number[];
  /** Linhas físicas vazias, ignoradas. */
  emBranco: number;
}

export function lerCsv(texto: string, separador = ";"): string[][] {
  return lerCsvComLinhas(texto, separador).registros;
}

export function lerCsvComLinhas(texto: string, separador = ";"): LeituraCsv {
  const fisicas = (texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto).split("\n");
  if (fisicas.at(-1) === "") fisicas.pop();
  const registros: string[][] = [];
  const linhas: number[] = [];
  let emBranco = 0;
  for (let i = 0; i < fisicas.length; i++) {
    const linha = semCr(fisicas[i] ?? "");
    if (linha === "") {
      emBranco++;
      continue;
    }
    linhas.push(i + 1);
    if (!linha.includes('"')) {
      registros.push(linha.split(separador));
      continue;
    }
    const lido = lerComAspas(fisicas, i, separador);
    registros.push(lido.campos);
    i = lido.ultima;
  }
  return { registros, linhas, emBranco };
}

const semCr = (linha: string) => (linha.endsWith("\r") ? linha.slice(0, -1) : linha);

/**
 * Lê um registro a partir da linha física `inicio` (índice de `fisicas`). Um campo entre aspas que chega ao fim da
 * linha continua na seguinte, com `\n` no lugar da quebra. Devolve os campos e o índice da última linha usada.
 */
function lerComAspas(
  fisicas: readonly string[],
  inicio: number,
  separador: string,
): { campos: string[]; ultima: number } {
  const campos: string[] = [];
  let campo = "";
  let entreAspas = false;
  let aberturaDasAspas = inicio;
  let i = inicio;
  let linha = semCr(fisicas[i] ?? "");
  for (let j = 0; ; j++) {
    if (j >= linha.length) {
      if (!entreAspas) break;
      if (++i >= fisicas.length) throw new CsvInvalido("Aspas sem fechar", aberturaDasAspas + 1);
      campo += "\n";
      linha = semCr(fisicas[i] ?? "");
      j = -1;
      continue;
    }
    const c = linha.charAt(j);
    if (entreAspas) {
      if (c === '"' && linha.charAt(j + 1) === '"') {
        campo += '"';
        j++;
      } else if (c === '"') {
        entreAspas = false;
        const proximo = linha.charAt(j + 1);
        if (proximo !== "" && proximo !== separador) {
          throw new CsvInvalido("Texto depois de fechar as aspas", i + 1);
        }
      } else campo += c;
    } else if (c === '"' && campo === "") {
      // Fora das aspas, campo vazio é sempre começo de campo: depois de fechar aspas só vem o separador.
      entreAspas = true;
      aberturaDasAspas = i;
    } else if (c === separador) {
      campos.push(campo);
      campo = "";
    } else campo += c;
  }
  campos.push(campo);
  return { campos, ultima: i };
}
