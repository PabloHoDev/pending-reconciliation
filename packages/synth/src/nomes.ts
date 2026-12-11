import type { Aleatorio } from "./aleatorio.ts";
import { existe } from "./existe.ts";

/**
 * Vocabulário inventado da Orvalia: cidades, parceiros e pessoas saem de combinações destas listas.
 * Nada aqui vem de cadastro real.
 */

const PREFIXOS_CIDADE = [
  "Vila",
  "Porto",
  "Nova",
  "Santa",
  "Campo",
  "Alto",
  "Barra",
  "Lagoa",
  "Serra",
  "Ponte",
  "Morro",
  "Vale",
] as const;

const RAIZES_CIDADE = [
  "Aruã",
  "Juremal",
  "Cajuí",
  "Ubiraci",
  "Mororé",
  "Ipanã",
  "Coruí",
  "Jatobal",
  "Araçá",
  "Caraúna",
  "Tibiri",
  "Guaraçu",
  "Anajá",
  "Juçara",
  "Ibirá",
  "Tapiú",
  "Ocaré",
  "Murici",
  "Jaciá",
  "Pacuí",
] as const;

const SILABAS_INICIO = [
  "AL",
  "BE",
  "CA",
  "DO",
  "FER",
  "GA",
  "LU",
  "MA",
  "NO",
  "OR",
  "PA",
  "RI",
  "SA",
  "TA",
  "VE",
  "ZA",
  "TRA",
  "BRA",
  "CRE",
  "FLO",
  "GRA",
  "PRI",
  "QUI",
  "SOL",
] as const;

const SILABAS_FIM = [
  "LUZ",
  "NOR",
  "VAL",
  "MAR",
  "TEX",
  "LOG",
  "VIA",
  "RIO",
  "SUL",
  "FAR",
  "BEL",
  "DIA",
  "TON",
  "MAX",
  "LIS",
] as const;

const SEGMENTOS = [
  "CARGAS",
  "TRANSPORTES",
  "LOGÍSTICA",
  "EXPRESSO",
  "ENTREGAS",
  "FRETES",
  "DISTRIBUIÇÃO",
  "SERVIÇOS LOGÍSTICOS",
] as const;

/** LTDA aparece mais vezes de propósito: é a forma mais comum. */
const TIPOS_EMPRESA = ["LTDA", "LTDA", "LTDA", "LTDA", "ME", "EIRELI", "S.A."] as const;

const PRENOMES = [
  "Ana",
  "Bruno",
  "Carla",
  "Diego",
  "Elisa",
  "Fábio",
  "Gabriela",
  "Heitor",
  "Iara",
  "João",
  "Karina",
  "Lucas",
  "Marina",
  "Nicolas",
  "Olívia",
  "Paulo",
  "Rafaela",
  "Samuel",
  "Tatiane",
  "Vinícius",
  "Yasmin",
  "Caio",
  "Débora",
  "Otávio",
] as const;

const SOBRENOMES = [
  "Almeida",
  "Barros",
  "Cardoso",
  "Duarte",
  "Esteves",
  "Freitas",
  "Guimarães",
  "Holanda",
  "Lacerda",
  "Macedo",
  "Nogueira",
  "Pacheco",
  "Queiroz",
  "Rezende",
  "Sampaio",
  "Teixeira",
  "Valente",
  "Xavier",
  "Bezerra",
  "Moura",
] as const;

/**
 * Chave para garantir que dois nomes do mundo são diferentes de verdade: sem acento, sem
 * pontuação, em caixa alta e com espaços simples.
 *
 * É de propósito independente da normalização do motor (RN-01): o mundo e o gabarito não podem
 * herdar um bug do código que eles avaliam.
 */
export function chaveDeNome(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function nomeDeCidade(a: Aleatorio): string {
  return `${a.escolher(PREFIXOS_CIDADE)} ${a.escolher(RAIZES_CIDADE)}`;
}

export function nomeDePessoa(a: Aleatorio): string {
  return `${a.escolher(PRENOMES)} ${a.escolher(SOBRENOMES)}`;
}

/** Raiz inventada do nome fantasia, como `TRANSLUZ` ou `GRAVIA`. */
function raizDeParceiro(a: Aleatorio): string {
  // Sem sílaba repetida em sequência (`CACAFAR`, `MAMAR`), que não parece nome de empresa.
  const inicio = a.escolher(SILABAS_INICIO);
  const meio = a.chance(0.5) ? a.escolher(SILABAS_INICIO.filter((s) => s !== inicio)) : "";
  const anterior = meio || inicio;
  return `${inicio}${meio}${a.escolher(SILABAS_FIM.filter((s) => !s.startsWith(anterior)))}`;
}

/** Nome oficial de um parceiro logístico: transportadora ou agregado autônomo. */
export function nomeDeParceiro(a: Aleatorio): string {
  if (a.chance(0.1)) {
    // Agregado autônomo: firma individual no nome da pessoa.
    return `${nomeDePessoa(a).toUpperCase()} TRANSPORTES ME`;
  }
  return `${raizDeParceiro(a)} ${a.escolher(SEGMENTOS)} ${a.escolher(TIPOS_EMPRESA)}`;
}

const VOGAIS = "AEIOU";
const CONSOANTES = "BCDFGLMNPRSTVZ";

/**
 * Distância de edição entre dois textos (Damerau-Levenshtein na versão OSA): trocar, inserir ou tirar uma letra, ou
 * inverter duas vizinhas, conta uma edição. É a régua do gerador para "muito parecido" (RN-11): duas chaves
 * (`chaveDeNome`) a uma edição são o mesmo nome com um erro de digitação. Fica aqui, e não no motor, pela mesma razão
 * de `chaveDeNome`: o gabarito não pode herdar a medida que ele avalia.
 */
export function distanciaDeEdicao(x: string, y: string): number {
  const a = [...x];
  const b = [...y];
  // Três linhas da tabela bastam: a inversão olha duas linhas para trás.
  let antes = new Uint16Array(b.length + 1);
  let anterior = Uint16Array.from({ length: b.length + 1 }, (_, j) => j);
  let atual = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    atual[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      let melhor = Math.min(em(anterior, j) + 1, em(atual, j - 1) + 1, em(anterior, j - 1) + custo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        melhor = Math.min(melhor, em(antes, j - 2) + 1);
      }
      atual[j] = melhor;
    }
    [antes, anterior, atual] = [anterior, atual, antes];
  }
  return em(anterior, b.length);
}

const em = (linha: Uint16Array, j: number) => existe(linha[j], `coluna ${j} da distância`);

/** Os erros de digitação que geram um nome parecido (RN-11). */
export const ERROS_DE_DIGITACAO = ["troca", "letra_a_mais", "letra_a_menos", "inversao"] as const;

/**
 * Nome muito parecido com outro (RN-11): um erro de digitação na primeira palavra, sorteado entre trocar uma letra
 * por outra do mesmo tipo (`SOLPRILOG` → `SOLPRELOG`), repetir uma letra (`SOLPRIILOG`), perder uma letra
 * (`SOLPRLOG`) ou inverter duas vizinhas (`SOLPIRLOG`). A primeira letra e o resto do nome ficam iguais, e as chaves
 * dos dois nomes ficam a uma edição (`distanciaDeEdicao`).
 */
export function nomeParecido(a: Aleatorio, nome: string): string {
  const [primeira = "", ...resto] = nome.split(" ");
  const letra = (c: string | undefined) =>
    c !== undefined && (VOGAIS.includes(c) || CONSOANTES.includes(c));
  const letras = [...primeira];
  const letraEm = (i: number) => existe(letras[i], `letra ${i} de "${primeira}"`);
  const posicoes = letras.flatMap((c, i) => (i > 0 && letra(c) ? [i] : []));
  const montar = (nova: string[]) => [nova.join(""), ...resto].join(" ");

  const erros: Record<(typeof ERROS_DE_DIGITACAO)[number], (() => string) | null> = {
    troca:
      posicoes.length === 0
        ? null
        : () => {
            const i = a.escolher(posicoes);
            const atual = letraEm(i);
            const grupo = VOGAIS.includes(atual) ? VOGAIS : CONSOANTES;
            return montar(letras.with(i, a.escolher([...grupo.replace(atual, "")])));
          },
    letra_a_mais:
      posicoes.length === 0
        ? null
        : () => {
            const i = a.escolher(posicoes);
            return montar(letras.toSpliced(i, 0, letraEm(i)));
          },
    // Palavra curta demais perderia a cara do nome.
    letra_a_menos:
      posicoes.length === 0 || letras.length < 5
        ? null
        : () => montar(letras.toSpliced(a.escolher(posicoes), 1)),
    inversao: (() => {
      const pares = posicoes.filter((i) => letra(letras[i + 1]) && letras[i] !== letras[i + 1]);
      return pares.length === 0
        ? null
        : () => {
            const i = a.escolher(pares);
            return montar(letras.with(i, letraEm(i + 1)).with(i + 1, letraEm(i)));
          };
    })(),
  };
  const possiveis = ERROS_DE_DIGITACAO.flatMap((e) => erros[e] ?? []);
  if (possiveis.length === 0) throw new Error(`Sem letra para variar em "${nome}"`);
  return a.escolher(possiveis)();
}

/**
 * O nome como alguém digitou no ERP (seção 6): sem acento, com `LTDA.` no lugar de `LTDA` ou com espaço duplo.
 * Muda o texto, mas não a chave (`chaveDeNome`): para a CRP é o mesmo parceiro. Diferente de `nomeParecido`,
 * que é outro parceiro.
 */
export function nomeDigitado(a: Aleatorio, nome: string): string {
  const semAcento = nome.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const palavras = nome.split(" ");
  const variacoes: (() => string)[] = [
    () => {
      const i = a.inteiro(1, palavras.length - 1);
      return [...palavras.slice(0, i), "", ...palavras.slice(i)].join(" ");
    },
  ];
  if (semAcento !== nome) variacoes.push(() => semAcento);
  if (nome.endsWith(" LTDA")) variacoes.push(() => `${nome}.`);
  return a.escolher(variacoes)();
}
