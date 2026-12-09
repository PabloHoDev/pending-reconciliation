/**
 * Leitor do CSV do ERP: separador `;`, aspas com `""` escapado, linhas `\r\n` ou `\n`, BOM opcional no começo.
 *
 * O extrato tem ~40 mil linhas e ~10 MB. A maioria das linhas não tem aspas, então cada linha é quebrada com
 * `split`; só as que têm aspas passam pelo leitor caractere a caractere, que também junta um campo entre aspas que
 * atravesse a quebra de linha.
 */
export class CsvInvalido extends Error {
  readonly linha: number;

  constructor(mensagem: string, linha: number) {
    super(`${mensagem} (linha ${linha} do arquivo)`);
    this.name = "CsvInvalido";
    this.linha = linha;
  }
}

export function lerCsv(texto: string, separador = ";"): string[][] {
  const fisicas = (texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto).split("\n");
  if (fisicas.at(-1) === "") fisicas.pop();
  const registros: string[][] = [];
  for (let i = 0; i < fisicas.length; i++) {
    let linha = semCr(fisicas[i] ?? "");
    const inicio = i + 1;
    if (!linha.includes('"')) {
      registros.push(linha.split(separador));
      continue;
    }
    // Aspas abertas no fim da linha: o campo continua na próxima.
    while (contarAspas(linha) % 2 === 1) {
      if (++i >= fisicas.length) throw new CsvInvalido("Aspas sem fechar", inicio);
      linha += `\n${semCr(fisicas[i] ?? "")}`;
    }
    registros.push(lerComAspas(linha, separador, inicio));
  }
  return registros;
}

const semCr = (linha: string) => (linha.endsWith("\r") ? linha.slice(0, -1) : linha);

function contarAspas(texto: string): number {
  let n = 0;
  for (let i = texto.indexOf('"'); i !== -1; i = texto.indexOf('"', i + 1)) n++;
  return n;
}

function lerComAspas(linha: string, separador: string, numero: number): string[] {
  const campos: string[] = [];
  let campo = "";
  let entreAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha.charAt(i);
    if (entreAspas) {
      if (c === '"' && linha.charAt(i + 1) === '"') {
        campo += '"';
        i++;
      } else if (c === '"') {
        entreAspas = false;
        const proximo = linha.charAt(i + 1);
        if (proximo !== "" && proximo !== separador) {
          throw new CsvInvalido("Texto depois de fechar as aspas", numero);
        }
      } else campo += c;
    } else if (c === '"' && campo === "") entreAspas = true;
    else if (c === separador) {
      campos.push(campo);
      campo = "";
    } else campo += c;
  }
  campos.push(campo);
  return campos;
}
