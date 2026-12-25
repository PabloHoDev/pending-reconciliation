/**
 * Procura os termos da lista local `.sensitive-terms.txt` (fora do Git) no repositório.
 *
 *   node scripts/checar-termos.ts              arquivos versionados e novos, como estão no disco
 *   node scripts/checar-termos.ts --historico  também todo o histórico: conteúdo e mensagens de commit, e a
 *                                              assinatura de ferramenta nos commits que ainda não estão na main
 *
 * `TERMOS_SENSIVEIS` troca o caminho da lista (o CI a escreve do segredo `SENSITIVE_TERMS` num arquivo temporário,
 * #173), e `PR_TITULO` e `PR_CORPO`, quando vêm, entram na busca. Saída: 0 sem achados, 1 com achados, 2 sem lista ou
 * com lista vazia. A saída nunca mostra o termo, só o número dele na lista, nem o caminho de arquivo que tenha um.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { linhasComAssinatura } from "./assinatura.ts";
import { caminhoSeguro, criarBuscador, lerTermos, pareceBinario, type Achado } from "./termos.ts";

const LISTA = ".sensitive-terms.txt";
const MAX_BUFFER = 512 * 1024 * 1024;

const git = (args: string[], input?: Buffer): Buffer =>
  execFileSync("git", args, { maxBuffer: MAX_BUFFER, ...(input ? { input } : {}) });

const raiz = git(["rev-parse", "--show-toplevel"]).toString().trim();
const caminhoLista = process.env["TERMOS_SENSIVEIS"] ?? join(raiz, LISTA);

if (!existsSync(caminhoLista)) {
  console.error(
    `Lista de termos não encontrada em ${caminhoLista}.\n` +
      `Crie o arquivo (um termo por linha) antes de dar push. Ele fica fora do Git.`,
  );
  process.exit(2);
}
const termos = lerTermos(readFileSync(caminhoLista, "utf8"));
if (termos.length === 0) {
  console.error(
    `A lista ${caminhoLista} não tem nenhum termo. Sem termos, a busca não prova nada.`,
  );
  process.exit(2);
}

const buscar = criarBuscador(termos);
const formatar = (onde: string, achados: Achado[]) =>
  achados.map((a) => `  ${onde}:${a.linha}  termo nº ${a.termo}`);
/** O caminho entra na saída só sem termo; com termo, vira achado e sai omitido (`caminhoSeguro`). */
const caminhosAcusados = new Set<string>();
function acusarCaminho(caminho: string): string {
  const { onde, termosNoCaminho } = caminhoSeguro(caminho, buscar);
  if (!caminhosAcusados.has(caminho)) {
    caminhosAcusados.add(caminho);
    saida.push(...termosNoCaminho.map((t) => `  ${onde}  termo nº ${t} no caminho do arquivo`));
  }
  return onde;
}
let saida: string[] = [];

// 1. Árvore de trabalho: versionados e novos ainda não ignorados, com o conteúdo atual do disco.
const arquivos = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
  .toString()
  .split("\0")
  .filter((f) => f !== "" && existsSync(join(raiz, f)));
for (const arquivo of arquivos) {
  const onde = acusarCaminho(arquivo);
  const conteudo = readFileSync(join(raiz, arquivo));
  if (pareceBinario(conteudo)) continue;
  saida.push(...formatar(onde, buscar(conteudo.toString("utf8"))));
}
relatar(`Arquivos atuais (${arquivos.length})`, saida);
let encontrou = saida.length > 0;

if (process.argv.includes("--historico")) {
  // 2. Todo conteúdo que já passou por algum commit, de qualquer branch.
  saida = [];
  caminhosAcusados.clear();
  const objetos = git(["rev-list", "--all", "--objects"]).toString().trim().split("\n");
  const caminhoDe = new Map<string, string>();
  for (const linha of objetos) {
    const [sha, ...caminho] = linha.split(" ");
    if (sha && caminho.length > 0 && !caminhoDe.has(sha)) caminhoDe.set(sha, caminho.join(" "));
  }
  const blobs = [...caminhoDe.keys()];
  for (const { sha, conteudo } of lerBlobs(blobs)) {
    const onde = `${acusarCaminho(caminhoDe.get(sha) ?? "")} (blob ${sha.slice(0, 7)})`;
    if (pareceBinario(conteudo)) continue;
    saida.push(...formatar(onde, buscar(conteudo.toString("utf8"))));
  }
  relatar(`Conteúdo no histórico (${blobs.length} versões de arquivo)`, saida);
  encontrou ||= saida.length > 0;

  // 3. Mensagens de commit.
  saida = [];
  const commits = git(["log", "--all", "--format=%H%x00%B%x00"]).toString().split("\0");
  for (let i = 0; i + 1 < commits.length; i += 2) {
    const sha = (commits[i] ?? "").trim();
    saida.push(...formatar(`commit ${sha.slice(0, 7)}`, buscar(commits[i + 1] ?? "")));
  }
  relatar(`Mensagens de commit (${Math.floor(commits.length / 2)})`, saida);
  encontrou ||= saida.length > 0;

  // 4. Assinatura de ferramenta nos commits que o push vai levar (#178). Os da main já entraram e não se reescrevem.
  saida = [];
  const temMain = git(["branch", "-r", "--list", "origin/main"]).toString().trim() !== "";
  const novos = git([
    "log",
    "--format=%H%x00%B%x00",
    "HEAD",
    ...(temMain ? ["--not", "origin/main"] : []),
  ])
    .toString()
    .split("\0");
  for (let i = 0; i + 1 < novos.length; i += 2) {
    const sha = (novos[i] ?? "").trim();
    for (const linha of linhasComAssinatura(novos[i + 1] ?? "")) {
      saida.push(`  commit ${sha.slice(0, 7)}  assinatura de ferramenta: "${linha}"`);
    }
  }
  relatar(`Assinatura nos commits fora da main (${Math.floor(novos.length / 2)})`, saida);
  encontrou ||= saida.length > 0;
}

// 5. No CI, o título e o corpo do PR, que viram a mensagem do commit da main no squash (#173).
const textosDoPr = [
  ["título do PR", process.env["PR_TITULO"]],
  ["corpo do PR", process.env["PR_CORPO"]],
].filter((par): par is [string, string] => Boolean(par[1]));
if (textosDoPr.length > 0) {
  saida = [];
  for (const [onde, texto] of textosDoPr) saida.push(...formatar(onde, buscar(texto)));
  relatar("Título e corpo do PR", saida);
  encontrou ||= saida.length > 0;
}

console.log(
  encontrou
    ? "\nTermo sensível ou assinatura encontrados. Corrija antes do push (no histórico, reescreva só a sua branch)."
    : `\nNenhum dos ${termos.length} termos foi encontrado.`,
);
process.exit(encontrou ? 1 : 0);

function relatar(titulo: string, linhas: string[]) {
  console.log(`${titulo}: ${linhas.length === 0 ? "limpo" : `${linhas.length} ocorrência(s)`}`);
  for (const l of linhas) console.log(l);
}

/** Lê vários objetos do Git de uma vez (`cat-file --batch`), filtrando só os que são arquivo. */
function lerBlobs(shas: string[]): { sha: string; conteudo: Buffer }[] {
  if (shas.length === 0) return [];
  const tipos = git(
    ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
    Buffer.from(shas.join("\n") + "\n"),
  )
    .toString()
    .trim()
    .split("\n")
    .map((l) => l.split(" "))
    .filter(([, tipo]) => tipo === "blob")
    .map(([sha]) => sha ?? "");

  const lote = git(["cat-file", "--batch"], Buffer.from(tipos.join("\n") + "\n"));
  const resultado: { sha: string; conteudo: Buffer }[] = [];
  let pos = 0;
  while (pos < lote.length) {
    const fimCabecalho = lote.indexOf(0x0a, pos);
    const [sha = "", , tamanho = "0"] = lote.subarray(pos, fimCabecalho).toString().split(" ");
    const inicio = fimCabecalho + 1;
    const fim = inicio + Number(tamanho);
    resultado.push({ sha, conteudo: lote.subarray(inicio, fim) });
    pos = fim + 1; // pula a quebra de linha depois do conteúdo
  }
  return resultado;
}
