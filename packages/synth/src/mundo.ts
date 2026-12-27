import type { Equipe } from "@orvalia/db";
import { criarAleatorio, type Aleatorio } from "./aleatorio.ts";
import { existe } from "./existe.ts";
import {
  chaveDeNome,
  distanciaDeEdicao,
  nomeDeCidade,
  nomeDeParceiro,
  nomeDePessoa,
  nomeParecido,
} from "./nomes.ts";

/** Calibração do mundo (docs/negocio-orvalia.md, seção 6). */
export const PARAMETROS_MUNDO = {
  parceirosCarteira: 20,
  /** Inclui os parceiros de nome parecido com a carteira. */
  parceirosFora: 2000,
  /**
   * RN-11: parceiros de fora parecidos com a carteira que a CRP não conhece e que geram aviso. Mais de um, de parceiros
   * diferentes da carteira, para a fila do cadastro do demo não esvaziar com a primeira decisão (#180).
   */
  parecidosDesconhecidos: 5,
  filiaisPorRegiao: { min: 2, max: 5 },
  analistasCentral: 4,
} as const;

/** As 13 regiões são fixas (docs/negocio-orvalia.md, seção 1). */
export const REGIOES = [
  ["R01", "Vale do Aruã"],
  ["R02", "Serra Morena"],
  ["R03", "Costa dos Ventos"],
  ["R04", "Baixada Verde"],
  ["R05", "Sertão Novo"],
  ["R06", "Cerrado Central"],
  ["R07", "Ribeira Funda"],
  ["R08", "Litoral Leste"],
  ["R09", "Planalto Sul"],
  ["R10", "Campos do Oeste"],
  ["R11", "Chapada Alta"],
  ["R12", "Delta Norte"],
  ["R13", "Fronteira Azul"],
] as const;

export interface Regiao {
  codigo: string;
  nome: string;
  /** Cidade do hub regional: a da primeira filial da região. */
  cidadeHub: string;
}

export interface Filial {
  codigo: string;
  regiao: string;
  cidade: string;
}

export interface MembroEquipe {
  nome: string;
  equipe: Equipe;
  /** Só analistas de hub têm região (mesma regra de `crp.equipe`). */
  regiao: string | null;
}

export interface Parceiro {
  /** Código do parceiro no ERP (`P00001`…), sorteado para a carteira não ficar no começo. */
  codigo: string;
  /** Nome oficial. O extrato traz o nome como digitado, às vezes diferente. */
  nome: string;
}

export interface ParceiroCarteira extends Parceiro {
  regiao: string;
  cidadeHub: string;
  analistaHub: string;
  analistaCentral: string;
}

export interface ParceiroFora extends Parceiro {
  /** RN-11: código do parceiro da carteira cujo nome é muito parecido com o deste. */
  parecidoCom: string | null;
  /** RN-11: a CRP já conhece este parceiro (`crp.parceiros_fora`), então o aviso não aparece. */
  conhecidoPelaCrp: boolean;
}

export interface Mundo {
  semente: number;
  regioes: Regiao[];
  filiais: Filial[];
  equipe: MembroEquipe[];
  carteira: ParceiroCarteira[];
  fora: ParceiroFora[];
}

/**
 * Gera o mundo da Orvalia: regiões, filiais, equipe e parceiros. A mesma semente gera sempre o
 * mesmo mundo. Cada parte sorteia na própria sequência (`derivar`), para que mudar uma não mexa
 * nas outras.
 */
export function gerarMundo(semente: number): Mundo {
  const raiz = criarAleatorio(semente, "mundo");
  const nomesUsados = new Set<string>();

  const { regioes, filiais } = gerarRegioesEFiliais(raiz.derivar("filiais"));
  const equipe = gerarEquipe(raiz.derivar("equipe"));
  const carteiraRascunho = gerarCarteira(raiz.derivar("carteira"), regioes, equipe, nomesUsados);
  const parecidos = gerarParecidos(raiz.derivar("parecidos"), carteiraRascunho, nomesUsados);
  // RN-11: só os parecidos sorteados acima ficam a uma edição da carteira. Um parecido por acaso seria um aviso que
  // o gabarito não conhece, e o motor seria punido por acertar.
  const chavesDaCarteira = carteiraRascunho.map((p) => chaveDeNome(p.nome));
  const longeDaCarteira = (nome: string) => {
    const chave = chaveDeNome(nome);
    // Tamanhos a mais de uma letra de distância já estão a mais de uma edição.
    return chavesDaCarteira.every(
      (c) => Math.abs(c.length - chave.length) > 1 || distanciaDeEdicao(chave, c) > 1,
    );
  };
  const outros = gerarNomesUnicos(
    raiz.derivar("fora"),
    PARAMETROS_MUNDO.parceirosFora - parecidos.length,
    nomeDeParceiro,
    nomesUsados,
    longeDaCarteira,
  ).map((nome): ForaRascunho => ({ nome, parecidoComNome: null, conhecidoPelaCrp: false }));
  const foraRascunho = [...parecidos, ...outros];

  // Os códigos do ERP são distribuídos ao acaso entre todos os parceiros, carteira primeiro.
  const total = carteiraRascunho.length + foraRascunho.length;
  const codigos = raiz
    .derivar("codigos")
    .embaralhar(Array.from({ length: total }, (_, i) => `P${String(i + 1).padStart(5, "0")}`));

  const carteira = carteiraRascunho.map((p, i) => ({
    codigo: existe(codigos[i], "código do ERP"),
    ...p,
  }));
  const codigoDaCarteira = new Map(carteira.map((p) => [p.nome, p.codigo]));
  const fora = foraRascunho.map(({ parecidoComNome, ...p }, i) => ({
    codigo: existe(codigos[carteira.length + i], "código do ERP"),
    ...p,
    parecidoCom:
      parecidoComNome === null
        ? null
        : existe(codigoDaCarteira.get(parecidoComNome), `parceiro ${parecidoComNome}`),
  }));

  const porCodigo = <T extends Parceiro>(a: T, b: T) => a.codigo.localeCompare(b.codigo);
  return {
    semente,
    regioes,
    filiais,
    equipe,
    carteira: carteira.sort(porCodigo),
    fora: fora.sort(porCodigo),
  };
}

function gerarRegioesEFiliais(a: Aleatorio): { regioes: Regiao[]; filiais: Filial[] } {
  // Uma região tem só uma filial (afeta a regra da praça, RN-01).
  const regiaoDeUmaFilial = a.escolher(REGIOES)[0];
  const cidadesUsadas = new Set<string>();
  const regioes: Regiao[] = [];
  const filiais: Filial[] = [];

  for (const [codigo, nome] of REGIOES) {
    const { min, max } = PARAMETROS_MUNDO.filiaisPorRegiao;
    const quantas = codigo === regiaoDeUmaFilial ? 1 : a.inteiro(min, max);
    const cidades = gerarNomesUnicos(a, quantas, nomeDeCidade, cidadesUsadas);
    for (const cidade of cidades) {
      filiais.push({
        codigo: `F${String(filiais.length + 1).padStart(3, "0")}`,
        regiao: codigo,
        cidade,
      });
    }
    regioes.push({ codigo, nome, cidadeHub: existe(cidades[0], `cidade do hub de ${codigo}`) });
  }
  return { regioes, filiais };
}

function gerarEquipe(a: Aleatorio): MembroEquipe[] {
  const usados = new Set<string>();
  const hub = REGIOES.map(([regiao]) => ({
    nome: gerarNomeUnico(a, nomeDePessoa, usados),
    equipe: "hub" as const,
    regiao,
  }));
  const central = gerarNomesUnicos(a, PARAMETROS_MUNDO.analistasCentral, nomeDePessoa, usados).map(
    (nome) => ({ nome, equipe: "central" as const, regiao: null }),
  );
  return [...hub, ...central];
}

function gerarCarteira(
  a: Aleatorio,
  regioes: Regiao[],
  equipe: MembroEquipe[],
  nomesUsados: Set<string>,
): Omit<ParceiroCarteira, "codigo">[] {
  const total = PARAMETROS_MUNDO.parceirosCarteira;
  const nomes = gerarNomesUnicos(a, total, nomeDeParceiro, nomesUsados);
  // Toda região tem ao menos um parceiro (uma guia por região no Acompanhamento); o resto é sorteado.
  const regioesDosParceiros = [
    ...a.embaralhar(regioes),
    ...Array.from({ length: total - regioes.length }, () => a.escolher(regioes)),
  ];
  const centrais = equipe.filter((m) => m.equipe === "central");

  return nomes.map((nome, i) => {
    const regiao = existe(regioesDosParceiros[i], `região do parceiro ${nome}`);
    const hub = existe(
      equipe.find((m) => m.equipe === "hub" && m.regiao === regiao.codigo),
      `analista de hub de ${regiao.codigo}`,
    );
    return {
      nome,
      regiao: regiao.codigo,
      cidadeHub: regiao.cidadeHub,
      analistaHub: hub.nome,
      analistaCentral: a.escolher(centrais).nome,
    };
  });
}

/**
 * RN-11: parceiros de fora com nome muito parecido com um da carteira (um erro de digitação, `nomeParecido`), cada um
 * de um parceiro diferente. A CRP já conhece o primeiro (sem aviso); os outros, não (o aviso deve aparecer, #180). A
 * ordem dos sorteios é a mesma de quando havia um só desconhecido: os dois primeiros não mudam.
 */
function gerarParecidos(
  a: Aleatorio,
  carteira: Omit<ParceiroCarteira, "codigo">[],
  nomesUsados: Set<string>,
): ForaRascunho[] {
  const [conhecido, ...outros] = a.embaralhar(carteira);
  const desconhecidos = outros.slice(0, PARAMETROS_MUNDO.parecidosDesconhecidos);
  if (desconhecidos.length < PARAMETROS_MUNDO.parecidosDesconhecidos) {
    throw new RangeError("A carteira é menor que o número de parecidos desconhecidos.");
  }
  const parecidoCom = (original: { nome: string }, conhecidoPelaCrp: boolean): ForaRascunho => {
    const nome = gerarNomeUnico(a, (x) => nomeParecido(x, original.nome), nomesUsados);
    return { nome, parecidoComNome: original.nome, conhecidoPelaCrp };
  };
  return [
    parecidoCom(existe(conhecido, "parceiro da carteira"), true),
    ...desconhecidos.map((p) => parecidoCom(p, false)),
  ];
}

/** Parceiro de fora antes do sorteio dos códigos: o parecido aponta para o nome da carteira. */
interface ForaRascunho {
  nome: string;
  parecidoComNome: string | null;
  conhecidoPelaCrp: boolean;
}

function gerarNomeUnico(a: Aleatorio, gerar: (a: Aleatorio) => string, usados: Set<string>) {
  return existe(gerarNomesUnicos(a, 1, gerar, usados)[0], "nome sorteado");
}

/**
 * Sorteia `quantos` nomes cuja chave ainda não foi usada no mundo e que passam em `aceitar`, e marca as chaves como
 * usadas.
 */
function gerarNomesUnicos(
  a: Aleatorio,
  quantos: number,
  gerar: (a: Aleatorio) => string,
  usados: Set<string>,
  aceitar: (nome: string) => boolean = () => true,
): string[] {
  const nomes: string[] = [];
  let tentativas = 0;
  while (nomes.length < quantos) {
    if (++tentativas > quantos * 100) {
      throw new Error(`Vocabulário pequeno demais para ${quantos} nomes distintos`);
    }
    const nome = gerar(a);
    const chave = chaveDeNome(nome);
    if (!usados.has(chave) && aceitar(nome)) {
      usados.add(chave);
      nomes.push(nome);
    }
  }
  return nomes;
}
