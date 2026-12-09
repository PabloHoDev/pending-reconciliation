/**
 * Leitor de CSV só para os testes: separador `;`, aspas com `""` escapado, linhas `\r\n`. O extrato não tem quebra
 * de linha dentro de campo, então cada linha é lida sozinha; só as que têm aspas passam pelo caminho lento.
 */
export function lerCsv(texto: string): string[][] {
  if (!texto.endsWith("\r\n")) throw new Error("CSV sem quebra de linha no fim");
  return texto
    .slice(0, -2)
    .split("\r\n")
    .map((linha) => (linha.includes('"') ? lerLinhaComAspas(linha) : linha.split(";")));
}

function lerLinhaComAspas(linha: string): string[] {
  const campos: string[] = [];
  let campo = "";
  let entreAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha.charAt(i);
    if (entreAspas) {
      if (c === '"' && linha[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') entreAspas = false;
      else campo += c;
    } else if (c === '"') entreAspas = true;
    else if (c === ";") {
      campos.push(campo);
      campo = "";
    } else campo += c;
  }
  campos.push(campo);
  return campos;
}
