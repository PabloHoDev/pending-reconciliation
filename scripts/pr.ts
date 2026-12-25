import { linhasComAssinatura } from "./assinatura.ts";

/**
 * Regras do título e do corpo do Pull Request (CONTRIBUTING, passo 4).
 *
 * O título vira a mensagem do commit no _Squash and merge_, então tem que estar em Conventional Commits. O corpo tem
 * que trazer o template preenchido e a issue. Funções puras: quem lê o evento do GitHub é `checar-pr.ts`.
 */

/** Tipos do Conventional Commits aceitos no título. */
export const TIPOS = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
] as const;

/** Escopos do CONTRIBUTING, mais os que o Dependabot e o lint já usam. */
export const ESCOPOS = [
  "engine",
  "synth",
  "db",
  "web",
  "analytics",
  "ci",
  "docs",
  "adr",
  "lint",
  "deps",
  "deps-dev",
  "dependabot",
] as const;

/** Seções do template que precisam de texto, além do comentário de instrução. */
export const SECOES_OBRIGATORIAS = ["O que muda", "Regras de negócio afetadas"] as const;

/** Quem abre PR sem o template: o corpo dele é gerado e não passa pelas regras do corpo. */
export const AUTORES_SEM_TEMPLATE = ["dependabot[bot]"] as const;

const TITULO = /^([a-z]+)(?:\(([^()\s]+)\))?(!)?: (\S.*)$/;
const REFERENCIA = /\b(?:closes|fixes|resolves|refs)\s+#\d+\b/i;
const REFERENCIA_SEM_NUMERO = /\b(?:closes|fixes|resolves|refs)\s+#(?!\d)/i;

export function checarTitulo(titulo: string): string[] {
  const casou = TITULO.exec(titulo.trim());
  if (!casou) {
    return [
      `Título fora de Conventional Commits: "${titulo}". Use "tipo(escopo): descrição", ` +
        `por exemplo "feat(engine): aplica o funil (RN-01)".`,
    ];
  }
  const [, tipo = "", escopo] = casou;
  const problemas: string[] = [];
  if (!(TIPOS as readonly string[]).includes(tipo)) {
    problemas.push(`Tipo "${tipo}" desconhecido. Tipos aceitos: ${TIPOS.join(", ")}.`);
  }
  if (escopo !== undefined && !(ESCOPOS as readonly string[]).includes(escopo)) {
    problemas.push(`Escopo "${escopo}" desconhecido. Escopos aceitos: ${ESCOPOS.join(", ")}.`);
  }
  return problemas;
}

/**
 * Tira os comentários HTML, como o GitHub faz ao mostrar o corpo. Repete até não sobrar nenhum, para que
 * `<!-<!---->-` não vire um comentário novo, e um `<!--` sem fecho esconde o resto do texto.
 */
export function semComentarios(texto: string): string {
  let anterior: string;
  do {
    anterior = texto;
    texto = texto.replace(/<!--[\s\S]*?-->/g, "");
  } while (texto !== anterior);
  const aberto = texto.indexOf("<!--");
  return aberto === -1 ? texto : texto.slice(0, aberto);
}

/** Tira blocos e trechos de código: um `Closes #` citado como exemplo não é referência a issue. */
export function semCodigo(texto: string): string {
  return texto.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}

/** Texto de uma seção `## Nome` até a próxima `## `, sem comentários HTML. `undefined` se a seção não existe. */
export function textoDaSecao(corpo: string, nome: string): string | undefined {
  const linhas = corpo.replace(/\r\n/g, "\n").split("\n");
  const inicio = linhas.findIndex((linha) => linha.trim() === `## ${nome}`);
  if (inicio === -1) return undefined;
  const fim = linhas.findIndex((linha, i) => i > inicio && linha.startsWith("## "));
  const trecho = linhas.slice(inicio + 1, fim === -1 ? undefined : fim).join("\n");
  return semComentarios(trecho).trim();
}

export function checarCorpo(corpo: string): string[] {
  if (corpo.trim() === "") return ["Corpo vazio. Preencha o template do PR."];
  const problemas: string[] = [];
  for (const secao of SECOES_OBRIGATORIAS) {
    const texto = textoDaSecao(corpo, secao);
    if (texto === undefined) problemas.push(`Falta a seção "## ${secao}" do template.`);
    else if (texto === "")
      problemas.push(`A seção "${secao}" está sem texto, só com o comentário do template.`);
  }
  const visivel = semCodigo(semComentarios(corpo));
  if (REFERENCIA_SEM_NUMERO.test(visivel)) {
    problemas.push(`Há um "Closes #" ou "Refs #" sem número de issue.`);
  }
  if (!REFERENCIA.test(visivel)) {
    problemas.push(`Falta a issue: "Closes #N" (fecha) ou "Refs #N" (só referencia).`);
  }
  return problemas;
}

export interface PullRequest {
  titulo: string;
  corpo: string;
  autor: string;
}

/**
 * O corpo vira o corpo do commit no squash: assinatura de ferramenta não entra (#178). O que está em código ou em
 * comentário não aparece no PR, mas vai para o commit do mesmo jeito, então conta.
 */
export function checarAssinatura(corpo: string): string[] {
  return linhasComAssinatura(corpo).map(
    (linha) =>
      `Tire a assinatura de ferramenta do corpo (ela iria para o commit da main): "${linha}".`,
  );
}

export function checarPr({ titulo, corpo, autor }: PullRequest): string[] {
  const semTemplate = (AUTORES_SEM_TEMPLATE as readonly string[]).includes(autor);
  return [
    ...checarTitulo(titulo),
    ...(semTemplate ? [] : checarCorpo(corpo)),
    ...checarAssinatura(corpo),
  ];
}
