import {
  normalizarNome,
  SITUACOES_GRAVADAS,
  type Equipe,
  type TabelaDoCadastro,
  type TransacaoDaCrp,
} from "@orvalia/db";
import { sql, type SQL } from "drizzle-orm";
import {
  esquemaDoPedidoDoCadastro,
  type PedidoDoCadastro,
  type ResultadoDoCadastro,
} from "../lib/cadastro.ts";
import type { Paginacao } from "../lib/paginacao.ts";
import type { Sessao } from "../lib/personas.ts";
import { autorDaEdicao, PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { chaveDoIp, consumir, SegredoDoLimiteInvalido } from "./limite.ts";

/**
 * O cadastro da CRP pela gestão (#132, RN-13, ADR-0012). A leitura roda como `orv_web`, que lê o cadastro e os
 * avisos. Cada ação da gestão, depois de autorizada aqui, roda como `orv_cadastro` (`SET LOCAL ROLE`), com quem fez em
 * `orv.usuario`: o banco recusa o cadastro inválido (gatilhos da migration `0017`), o nome em dois lugares (`0023`) e
 * grava a trilha em `audit.alteracoes_cadastro`, na mesma transação.
 */

/** O papel do banco das ações da gestão (ADR-0012). */
export const PAPEL_DO_CADASTRO = "orv_cadastro";

async function linhas<T>(tx: TransacaoDaCrp, consulta: SQL): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

function comoOrvWeb<T>(db: BancoDaAplicacao, corpo: (tx: TransacaoDaCrp) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    return corpo(tx);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Leitura

export interface ParceiroDaCarteira {
  id: number;
  nome: string;
  regiao: string;
  nomeDaRegiao: string;
  cidadeHub: string;
  analistaHubId: number;
  analistaHub: string;
  analistaCentralId: number;
  analistaCentral: string;
  ativo: boolean;
  aliases: string[];
  /** Protocolos dele no acompanhamento: a saída da carteira não mexe neles (RN-13). */
  abertos: number;
}

export function lerCarteira(db: BancoDaAplicacao): Promise<ParceiroDaCarteira[]> {
  return comoOrvWeb(db, (tx) =>
    linhas<ParceiroDaCarteira>(
      tx,
      sql`select p.id, p.nome, p.regiao, r.nome as "nomeDaRegiao", p.cidade_hub as "cidadeHub",
          p.analista_hub_id as "analistaHubId", h.nome as "analistaHub",
          p.analista_central_id as "analistaCentralId", c.nome as "analistaCentral", p.ativo,
          array(select a.nome_normalizado from crp.parceiro_aliases a where a.parceiro_id = p.id
                order by a.nome_normalizado) as aliases,
          (select count(*)::int from crp.protocolos x
           where x.parceiro_id = p.id and x.destino = 'acompanhamento') as abertos
        from crp.parceiros_carteira p
        join crp.regioes r on r.codigo = p.regiao
        join crp.equipe h on h.id = p.analista_hub_id
        join crp.equipe c on c.id = p.analista_central_id
        order by p.ativo desc, p.regiao, p.nome`,
    ),
  );
}

export interface MembroDaEquipe {
  id: number;
  nome: string;
  equipe: Equipe;
  regiao: string | null;
  ativo: boolean;
  /** Parceiros ativos da carteira pelos quais ele responde: enquanto houver, ele não fica inativo (RN-13). */
  parceiros: number;
}

export function lerEquipe(db: BancoDaAplicacao): Promise<MembroDaEquipe[]> {
  return comoOrvWeb(db, (tx) =>
    linhas<MembroDaEquipe>(
      tx,
      sql`select e.id, e.nome, e.equipe::text as equipe, e.regiao, e.ativo,
          (select count(*)::int from crp.parceiros_carteira p
           where p.ativo and e.id in (p.analista_hub_id, p.analista_central_id)) as parceiros
        from crp.equipe e
        order by e.equipe desc, e.regiao nulls first, e.nome`,
    ),
  );
}

export interface AliasDoCadastro {
  id: number;
  nome: string;
  nomeNormalizado: string;
  parceiro: string;
  parceiroAtivo: boolean;
  /** Da trilha do cadastro: a inclusão pela gestão. A implantação não passa pela trilha. */
  incluidoEm: Date | null;
  incluidoPor: string | null;
}

export function lerAliases(db: BancoDaAplicacao): Promise<AliasDoCadastro[]> {
  return comoOrvWeb(db, (tx) =>
    linhas<AliasDoCadastro>(
      tx,
      sql`select a.id, a.nome, a.nome_normalizado as "nomeNormalizado", p.nome as parceiro,
          p.ativo as "parceiroAtivo", t.em as "incluidoEm", t.usuario as "incluidoPor"
        from crp.parceiro_aliases a
        join crp.parceiros_carteira p on p.id = a.parceiro_id
        left join audit.alteracoes_cadastro t
          on t.tabela = 'parceiro_aliases' and t.registro = a.id and t.operacao = 'inclusao'
        order by p.nome, a.nome_normalizado`,
    ),
  );
}

/** Um nome de fora da carteira, parecido com um dela, ainda sem decisão da gestão (RN-11, RN-13). */
export interface AvisoParaRevisar {
  /** O nome normalizado: a chave da decisão. */
  nomeNormalizado: string;
  /** O nome como veio na primeira linha do aviso. */
  nome: string;
  parceiroId: number | null;
  parceiro: string;
  parceiroAtivo: boolean;
  similaridade: number;
  linhas: number;
  /** Até três protocolos das linhas do aviso, para a gestão conferir no extrato. */
  protocolos: string[];
}

export interface FilaDeAvisos {
  /** A gravação cujos avisos estão na fila: a última. Sem gravação, a fila é vazia. */
  gravacao: { id: string; dia: string } | null;
  avisos: AvisoParaRevisar[];
}

/** Uma lista de textos como parâmetro único, igual no PGlite e no `pg`: o Drizzle expandiria o array em vários. */
const lista = (textos: readonly string[]) =>
  sql`(select jsonb_array_elements_text(${JSON.stringify(textos)}::jsonb))`;

const SITUACOES = sql.raw(SITUACOES_GRAVADAS.map((s) => `'${s}'`).join(", "));
const PROTOCOLOS_NO_AVISO = 3;

/**
 * A fila: os avisos de parecido da última gravação, um por nome, menos os nomes que já têm lugar no cadastro (alias,
 * carteira ou de fora). O aviso decidido sai da fila na hora, e a gravação seguinte não o repete (RN-11).
 */
async function filaDeAvisos(tx: TransacaoDaCrp): Promise<FilaDeAvisos> {
  const [gravacao] = await linhas<{ id: string; dia: string }>(
    tx,
    sql`select id, dia_negocio::text as dia from audit.execucoes
      where modo = 'gravacao' and situacao in (${SITUACOES})
      order by dia_negocio desc limit 1`,
  );
  if (gravacao === undefined) return { gravacao: null, avisos: [] };
  const brutos = await linhas<{
    protocolo: string | null;
    parceiro: string;
    parecido_com: string;
    similaridade: number;
  }>(
    tx,
    sql`select protocolo, detalhe->>'parceiro' as parceiro, detalhe->>'parecidoCom' as parecido_com,
        (detalhe->>'similaridade')::float8 as similaridade
      from audit.avisos
      where execucao_id = ${gravacao.id} and tipo = 'parceiro_parecido'
      order by linha`,
  );
  const porNome = new Map<string, AvisoParaRevisar & { parecidoCom: string }>();
  for (const b of brutos) {
    const chave = normalizarNome(b.parceiro);
    const visto = porNome.get(chave);
    if (visto === undefined) {
      porNome.set(chave, {
        nomeNormalizado: chave,
        nome: b.parceiro,
        parecidoCom: b.parecido_com,
        parceiroId: null,
        parceiro: b.parecido_com,
        parceiroAtivo: false,
        similaridade: b.similaridade,
        linhas: 1,
        protocolos: b.protocolo === null ? [] : [b.protocolo],
      });
      continue;
    }
    visto.linhas++;
    visto.similaridade = Math.max(visto.similaridade, b.similaridade);
    if (b.protocolo !== null && visto.protocolos.length < PROTOCOLOS_NO_AVISO) {
      visto.protocolos.push(b.protocolo);
    }
  }
  if (porNome.size === 0) return { gravacao, avisos: [] };

  const nomes = [...porNome.keys()];
  const decididos = await linhas<{ nome: string }>(
    tx,
    sql`select nome_normalizado as nome from crp.parceiro_aliases where nome_normalizado in ${lista(nomes)}
      union select nome_normalizado from crp.parceiros_carteira where nome_normalizado in ${lista(nomes)}
      union select nome_normalizado from crp.parceiros_fora where nome_normalizado in ${lista(nomes)}`,
  );
  for (const { nome } of decididos) porNome.delete(nome);

  const parecidos = [...new Set([...porNome.values()].map((a) => a.parecidoCom))];
  const daCarteira = await linhas<{
    id: number;
    nome: string;
    normalizado: string;
    ativo: boolean;
  }>(
    tx,
    sql`select id, nome, nome_normalizado as normalizado, ativo from crp.parceiros_carteira
      where nome_normalizado in ${lista(parecidos)}`,
  );
  const carteira = new Map(daCarteira.map((p) => [p.normalizado, p]));
  const avisos = [...porNome.values()].map(({ parecidoCom, ...aviso }) => {
    const parceiro = carteira.get(parecidoCom);
    return parceiro === undefined
      ? aviso
      : {
          ...aviso,
          parceiroId: parceiro.id,
          parceiro: parceiro.nome,
          parceiroAtivo: parceiro.ativo,
        };
  });
  avisos.sort((a, b) => b.linhas - a.linhas || a.nomeNormalizado.localeCompare(b.nomeNormalizado));
  return { gravacao, avisos };
}

export function avisosParaRevisar(db: BancoDaAplicacao): Promise<FilaDeAvisos> {
  return comoOrvWeb(db, filaDeAvisos);
}

export interface AlteracaoDoCadastro {
  id: number;
  em: Date;
  usuario: string;
  tabela: TabelaDoCadastro;
  operacao: "inclusao" | "alteracao";
  registro: number;
  /** O nome do registro (parceiro, analista ou alias), da linha depois da alteração. */
  nome: string;
  /** Os campos que mudaram, já com o nome do analista no lugar do id. Na inclusão, vazio. */
  mudancas: { campo: string; antes: string; depois: string }[];
}

const CAMPOS_DA_TRILHA: Record<string, string> = {
  ativo: "Ativo",
  analista_hub_id: "Analista do hub",
  analista_central_id: "Analista da Central",
};

function textoDoValor(campo: string, valor: unknown, analistas: ReadonlyMap<number, string>) {
  if (valor === null || valor === undefined) return "—";
  if (campo === "ativo") return valor === true ? "sim" : "não";
  if (campo.startsWith("analista_") && typeof valor === "number") {
    return analistas.get(valor) ?? `#${valor}`;
  }
  return String(valor);
}

/** A trilha do cadastro, da mais recente para a mais antiga, paginada no banco. */
export function consultarTrilhaDoCadastro(
  db: BancoDaAplicacao,
  paginacao: Paginacao,
): Promise<{ linhas: AlteracaoDoCadastro[]; total: number }> {
  return comoOrvWeb(db, async (tx) => {
    const [contagem] = await linhas<{ n: number }>(
      tx,
      sql`select count(*)::int as n from audit.alteracoes_cadastro`,
    );
    const brutas = await linhas<{
      id: number;
      em: Date;
      usuario: string;
      tabela: TabelaDoCadastro;
      operacao: "inclusao" | "alteracao";
      registro: number;
      antes: Record<string, unknown> | null;
      depois: Record<string, unknown>;
    }>(
      tx,
      sql`select id::int as id, em, usuario, tabela::text as tabela, operacao::text as operacao, registro,
          antes, depois
        from audit.alteracoes_cadastro
        order by em desc, id desc
        limit ${paginacao.tamanho} offset ${paginacao.deslocamento}`,
    );
    const equipe = await linhas<{ id: number; nome: string }>(
      tx,
      sql`select id, nome from crp.equipe`,
    );
    const analistas = new Map(equipe.map((e) => [e.id, e.nome]));
    return {
      total: contagem?.n ?? 0,
      linhas: brutas.map(({ antes, depois, ...resto }) => ({
        ...resto,
        nome: String(depois["nome_normalizado"] ?? depois["nome"] ?? `#${resto.registro}`),
        mudancas:
          antes === null
            ? []
            : Object.keys(CAMPOS_DA_TRILHA)
                .filter(
                  (c) => c in depois && JSON.stringify(antes[c]) !== JSON.stringify(depois[c]),
                )
                .map((c) => ({
                  campo: CAMPOS_DA_TRILHA[c] ?? c,
                  antes: textoDoValor(c, antes[c], analistas),
                  depois: textoDoValor(c, depois[c], analistas),
                })),
      })),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Ações da gestão

const recusa = (
  motivo: Extract<ResultadoDoCadastro, { ok: false }>["motivo"],
  mensagem: string,
): ResultadoDoCadastro => ({ ok: false, motivo, mensagem });

/** Só a gestão da CRP mantém o cadastro (RN-13). Não depende do banco: sai antes do limite de taxa. */
export function autorizarCadastro(sessao: Sessao | undefined): ResultadoDoCadastro | undefined {
  if (sessao === undefined) return recusa("sem_sessao", "Escolha a persona da gestão da CRP.");
  if (sessao.persona !== "gestao") {
    return recusa("persona_sem_cadastro", "O cadastro é da gestão da CRP (RN-13).");
  }
  return undefined;
}

/** A recusa que o banco fez por uma regra do cadastro: a mensagem do gatilho, que começa por "RN-13:". */
function recusaDoBanco(e: unknown): ResultadoDoCadastro | undefined {
  for (let atual: unknown = e, i = 0; atual !== null && typeof atual === "object" && i < 10; i++) {
    const { code, message } = atual as { code?: unknown; message?: unknown };
    if (typeof code === "string" && typeof message === "string") {
      if (message.startsWith("RN-13:")) {
        return recusa(code === "23505" ? "ja_decidido" : "regra_do_cadastro", message);
      }
      // A outra decisão do mesmo nome chegou antes (o índice único de `nome_normalizado`).
      if (code === "23505")
        return recusa("ja_decidido", "Esse nome já foi decidido por outra pessoa.");
    }
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}

type Pedido = ReturnType<typeof esquemaDoPedidoDoCadastro.parse>;

async function decidirAviso(
  tx: TransacaoDaCrp,
  pedido: Extract<Pedido, { acao: "decidir_aviso" }>,
): Promise<ResultadoDoCadastro> {
  // O aviso vem da fila, lida pelo servidor: o nome que vai para o cadastro é o que o motor gravou.
  await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
  const fila = await filaDeAvisos(tx);
  const aviso = fila.avisos.find((a) => a.nomeNormalizado === normalizarNome(pedido.nome));
  if (aviso === undefined) {
    return recusa(
      "nao_encontrado",
      "Esse nome não está na fila: já foi decidido ou não teve aviso na última gravação.",
    );
  }
  await tx.execute(sql.raw(`set local role ${PAPEL_DO_CADASTRO}`));
  if (pedido.decisao === "nao_e") {
    await tx.execute(
      sql`insert into crp.parceiros_fora (nome, nome_normalizado)
        values (${aviso.nome}, ${aviso.nomeNormalizado})`,
    );
    return {
      ok: true,
      mensagem: `${aviso.nome} entrou nos parceiros conhecidos de fora: o aviso não aparece mais (RN-11).`,
    };
  }
  if (aviso.parceiroId === null || !aviso.parceiroAtivo) {
    return recusa(
      "regra_do_cadastro",
      `${aviso.parceiro} não está na carteira: devolva o parceiro à carteira antes de reconhecer a grafia.`,
    );
  }
  await tx.execute(
    sql`insert into crp.parceiro_aliases (parceiro_id, nome, nome_normalizado)
      values (${aviso.parceiroId}, ${aviso.nome}, ${aviso.nomeNormalizado})`,
  );
  return {
    ok: true,
    mensagem: `${aviso.nome} agora é alias de ${aviso.parceiro}: as linhas dessa grafia nascem na próxima gravação.`,
  };
}

async function trocarAnalista(
  tx: TransacaoDaCrp,
  pedido: Extract<Pedido, { acao: "trocar_analista" }>,
): Promise<ResultadoDoCadastro> {
  await tx.execute(sql.raw(`set local role ${PAPEL_DO_CADASTRO}`));
  const [parceiro] = await linhas<{ nome: string; regiao: string }>(
    tx,
    sql`select nome, regiao from crp.parceiros_carteira where id = ${pedido.parceiroId}`,
  );
  const [analista] = await linhas<{
    nome: string;
    equipe: Equipe;
    regiao: string | null;
    ativo: boolean;
  }>(
    tx,
    sql`select nome, equipe::text as equipe, regiao, ativo from crp.equipe where id = ${pedido.analistaId}`,
  );
  if (parceiro === undefined || analista === undefined) {
    return recusa("nao_encontrado", "Parceiro ou analista não encontrado no cadastro.");
  }
  // A mesma regra do gatilho, com uma mensagem melhor: o banco confere de novo.
  if (analista.equipe !== pedido.equipe || !analista.ativo) {
    return recusa(
      "regra_do_cadastro",
      `${analista.nome} não é analista ativo ${pedido.equipe === "hub" ? "do hub" : "da Central"}.`,
    );
  }
  if (pedido.equipe === "hub" && analista.regiao !== parceiro.regiao) {
    return recusa(
      "regra_do_cadastro",
      `${analista.nome} não é do hub de ${parceiro.regiao}, a região de ${parceiro.nome}.`,
    );
  }
  // A coluna sai do enum da equipe, nunca do texto do pedido.
  const coluna = pedido.equipe === "hub" ? sql`analista_hub_id` : sql`analista_central_id`;
  await tx.execute(
    sql`update crp.parceiros_carteira set ${coluna} = ${pedido.analistaId} where id = ${pedido.parceiroId}`,
  );
  return {
    ok: true,
    mensagem: `${analista.nome} responde por ${parceiro.nome} nos protocolos que nascerem daqui em diante.`,
  };
}

async function parceiroNaCarteira(
  tx: TransacaoDaCrp,
  pedido: Extract<Pedido, { acao: "parceiro_na_carteira" }>,
): Promise<ResultadoDoCadastro> {
  await tx.execute(sql.raw(`set local role ${PAPEL_DO_CADASTRO}`));
  const [parceiro] = await linhas<{ nome: string }>(
    tx,
    sql`update crp.parceiros_carteira set ativo = ${pedido.ativo} where id = ${pedido.parceiroId}
      returning nome`,
  );
  if (parceiro === undefined)
    return recusa("nao_encontrado", "Parceiro não encontrado na carteira.");
  return {
    ok: true,
    mensagem: pedido.ativo
      ? `${parceiro.nome} voltou à carteira: as linhas dele passam pelo funil na próxima gravação.`
      : `${parceiro.nome} saiu da carteira: não gera protocolo novo, e os que já estão na CRP seguem até concluir.`,
  };
}

async function analistaAtivo(
  tx: TransacaoDaCrp,
  pedido: Extract<Pedido, { acao: "analista_ativo" }>,
): Promise<ResultadoDoCadastro> {
  await tx.execute(sql.raw(`set local role ${PAPEL_DO_CADASTRO}`));
  const [analista] = await linhas<{ nome: string }>(
    tx,
    sql`update crp.equipe set ativo = ${pedido.ativo} where id = ${pedido.analistaId} returning nome`,
  );
  if (analista === undefined) return recusa("nao_encontrado", "Analista não encontrado na equipe.");
  return {
    ok: true,
    mensagem: pedido.ativo ? `${analista.nome} está ativo.` : `${analista.nome} ficou inativo.`,
  };
}

/** A recusa do servidor depois de aberta a transação: sai por exceção, para a transação ser desfeita. */
class RecusaDesfeita extends Error {
  readonly resultado: ResultadoDoCadastro;
  constructor(resultado: ResultadoDoCadastro) {
    super("recusa do cadastro");
    this.resultado = resultado;
  }
}

/**
 * Uma ação da gestão no cadastro, em nome de `autor` (`autorDaEdicao`). Recusa sem tocar no banco o pedido fora do
 * formato e a persona que não é a gestão; com a decisão sim, a escrita, a regra do banco e a trilha entram na mesma
 * transação. A recusa do banco (cadastro inválido, nome já decidido) volta como recusa, e a transação é desfeita.
 */
export async function aplicarNoCadastro(
  db: BancoDaAplicacao,
  sessao: Sessao | undefined,
  entrada: unknown,
  autor: string,
): Promise<ResultadoDoCadastro> {
  const lido = esquemaDoPedidoDoCadastro.safeParse(entrada);
  if (!lido.success) return recusa("pedido_invalido", "Pedido fora do formato.");
  const negado = autorizarCadastro(sessao);
  if (negado !== undefined) return negado;
  const pedido = lido.data;
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('orv.usuario', ${autor}, true)`);
      const resultado = await (pedido.acao === "decidir_aviso"
        ? decidirAviso(tx, pedido)
        : pedido.acao === "trocar_analista"
          ? trocarAnalista(tx, pedido)
          : pedido.acao === "parceiro_na_carteira"
            ? parceiroNaCarteira(tx, pedido)
            : analistaAtivo(tx, pedido));
      // A recusa do servidor depois de abrir a transação não deixa nada para trás.
      if (!resultado.ok) throw new RecusaDesfeita(resultado);
      return resultado;
    });
  } catch (e) {
    if (e instanceof RecusaDesfeita) return e.resultado;
    const doBanco = recusaDoBanco(e);
    if (doBanco !== undefined) return doBanco;
    throw e;
  }
}

/**
 * O pedido que a tela do cadastro faz, na ordem do servidor: formato e persona, o limite de taxa das edições por IP
 * (ADR-0004, item 1) e a ação, em nome de "persona Gestão da CRP, IP com hash Y".
 */
export async function cadastrarPelaTela(
  db: BancoDaAplicacao,
  sessao: Sessao | undefined,
  entrada: unknown,
  { ip, segredo, limite, agora }: ContextoDaRequisicao,
): Promise<ResultadoDoCadastro> {
  if (!esquemaDoPedidoDoCadastro.safeParse(entrada).success) {
    return recusa("pedido_invalido", "Pedido fora do formato.");
  }
  const negado = autorizarCadastro(sessao);
  if (negado !== undefined || sessao === undefined) {
    return negado ?? recusa("sem_sessao", "Escolha a persona da gestão da CRP.");
  }
  let chave: string;
  try {
    chave = chaveDoIp(ip, segredo);
  } catch (e) {
    if (!(e instanceof SegredoDoLimiteInvalido)) throw e;
    return recusa(
      "indisponivel",
      "Cadastro indisponível: o servidor está sem o segredo do limite de taxa.",
    );
  }
  const consumo = await consumir(db, "edicao", chave, limite, agora);
  if (!consumo.permitido) {
    return recusa(
      "limite_de_taxa",
      `Muitas edições seguidas deste endereço. Tente de novo em ${consumo.tenteEmSegundos} s.`,
    );
  }
  return aplicarNoCadastro(db, sessao, entrada, autorDaEdicao(sessao, chave));
}

export type { PedidoDoCadastro };
