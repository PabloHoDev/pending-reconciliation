import type { Aleatorio } from "./aleatorio.ts";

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
 * Nome muito parecido com outro (RN-11): troca uma letra da primeira palavra, vogal por vogal e
 * consoante por consoante, como `SOLPRILOG FRETES LTDA` → `SOLPRELOG FRETES LTDA`. A primeira
 * letra e o resto do nome ficam iguais.
 */
export function nomeParecido(a: Aleatorio, nome: string): string {
  const [primeira = "", ...resto] = nome.split(" ");
  const posicoes = [...primeira].flatMap((c, i) =>
    i > 0 && (VOGAIS.includes(c) || CONSOANTES.includes(c)) ? [i] : [],
  );
  if (posicoes.length === 0) throw new Error(`Sem letra para variar em "${nome}"`);
  const i = a.escolher(posicoes);
  const atual = primeira.charAt(i);
  const grupo = VOGAIS.includes(atual) ? VOGAIS : CONSOANTES;
  const nova = a.escolher([...grupo.replace(atual, "")]);
  return [`${primeira.slice(0, i)}${nova}${primeira.slice(i + 1)}`, ...resto].join(" ");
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
