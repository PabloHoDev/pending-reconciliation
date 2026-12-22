import {
  estagiosQueAEquipeRegistra,
  schema,
  type BancoDaCrp,
  type Destino,
  type Equipe,
} from "@orvalia/db";
import { and, eq, sql } from "drizzle-orm";
import { z } from "@/lib/zod";
import {
  CAMPOS_DA_EQUIPE,
  CAMPOS_EDITAVEIS,
  NOMES_DAS_PERSONAS,
  equipeDaPersona,
  type CampoDaEquipe,
  type Sessao,
} from "../lib/personas.ts";

/**
 * A autorização de toda edição de protocolo (ADR-0004, item 4; RN-09), conferida no servidor a cada pedido:
 *
 * 1. a persona da sessão (sem sessão, ou a gestão, não edita protocolo);
 * 2. o campo pedido é da equipe da persona;
 * 3. o protocolo é da região da sessão, quando a persona é hub. A região vem do cookie selado, nunca do pedido;
 * 4. o valor cabe no campo: estágio do catálogo da equipe para o destino (RN-12), analista ativo da equipe (e da
 *    região, no hub) e observação curta, sem caractere de controle;
 * 5. a `versao` lida ainda é a do banco (controle otimista).
 *
 * O banco é a segunda camada: a edição roda como `orv_web`, que só tem `UPDATE` nos campos das equipes, e o gatilho
 * `crp.registrar_alteracao_da_equipe` grava cada campo alterado em `audit.alteracoes`, com quem fez (`orv.usuario`).
 */

/** Até 280 caracteres, guardados e exibidos como texto puro (ADR-0004, item 2). */
export const TAMANHO_MAXIMO_DA_OBSERVACAO = 280;

/** O papel do banco com que a aplicação edita (RN-09). */
export const PAPEL_DA_APLICACAO = "orv_web";

const CONTROLE = /\p{Cc}/u;

/** O pedido como chega do navegador: tudo aqui é entrada de visitante. */
export const esquemaDoPedido = z.object({
  protocolo: z.string().trim().min(1).max(40),
  campo: z.enum(CAMPOS_EDITAVEIS),
  /** `null` (ou texto em branco) limpa o campo. */
  valor: z
    .string()
    .max(TAMANHO_MAXIMO_DA_OBSERVACAO)
    .nullable()
    .transform((v) => (v === null || v.trim() === "" ? null : v.trim())),
  versao: z.number().int().positive(),
});

export type Pedido = z.input<typeof esquemaDoPedido>;

export type MotivoDaRecusa =
  | "sem_sessao"
  | "persona_sem_edicao"
  | "pedido_invalido"
  | "campo_de_outra_equipe"
  | "protocolo_nao_encontrado"
  | "valor_fora_do_campo"
  | "conflito_de_versao";

export type Decisao = { ok: true } | { ok: false; motivo: MotivoDaRecusa; mensagem: string };

const recusa = (motivo: MotivoDaRecusa, mensagem: string): Decisao => ({
  ok: false,
  motivo,
  mensagem,
});

/** O que o servidor lê do protocolo para decidir: nada disso vem do navegador. */
export interface ProtocoloLido {
  regiao: string;
  destino: Destino;
}

const ESTAGIO: Record<Equipe, CampoDaEquipe> = { hub: "estagioHub", central: "estagioCentral" };
const ANALISTA: Record<Equipe, CampoDaEquipe> = { hub: "analistaHub", central: "analistaCentral" };

/** Itens 1 e 2: a persona edita protocolo e o campo é da equipe dela. Não depende do banco. */
export function autorizarCampo(
  sessao: Sessao | undefined,
  campo: CampoDaEquipe,
): { ok: true; equipe: Equipe } | Extract<Decisao, { ok: false }> {
  if (sessao === undefined) {
    return { ok: false, motivo: "sem_sessao", mensagem: "Escolha uma persona para editar." };
  }
  const equipe = equipeDaPersona(sessao.persona);
  if (equipe === undefined) {
    return {
      ok: false,
      motivo: "persona_sem_edicao",
      mensagem: "A gestão da CRP não edita protocolos, só o cadastro.",
    };
  }
  if (!(CAMPOS_DA_EQUIPE[equipe] as readonly string[]).includes(campo)) {
    return {
      ok: false,
      motivo: "campo_de_outra_equipe",
      mensagem: "Esse campo é da outra equipe (RN-09).",
    };
  }
  return { ok: true, equipe };
}

/**
 * A decisão inteira, pura. `protocolo` é `undefined` quando não existe; `analistasAtivos` são os nomes que a equipe
 * pode pôr no campo de analista daquele protocolo.
 */
export function decidirEdicao(
  sessao: Sessao | undefined,
  pedido: z.output<typeof esquemaDoPedido>,
  protocolo: ProtocoloLido | undefined,
  analistasAtivos: readonly string[],
): Decisao {
  const campo = autorizarCampo(sessao, pedido.campo);
  if (!campo.ok) return campo;
  const { equipe } = campo;
  // Protocolo de outra região e protocolo inexistente recebem a mesma resposta: a recusa não confirma que ele existe.
  if (
    protocolo === undefined ||
    (sessao?.persona === "hub" && protocolo.regiao !== sessao.regiao)
  ) {
    return recusa("protocolo_nao_encontrado", "Protocolo não encontrado na sua região.");
  }

  const valor = pedido.valor;
  if (valor !== null && CONTROLE.test(valor)) {
    return recusa("valor_fora_do_campo", "O texto tem caracteres de controle.");
  }
  if (pedido.campo === ESTAGIO[equipe]) {
    const catalogo = estagiosQueAEquipeRegistra(equipe, protocolo.destino);
    if (catalogo.length === 0) {
      return recusa(
        "valor_fora_do_campo",
        "Fora do acompanhamento, o estágio não se edita (RN-12).",
      );
    }
    if (valor !== null && !catalogo.includes(valor)) {
      return recusa("valor_fora_do_campo", "Estágio fora do catálogo da equipe (RN-12).");
    }
  }
  if (pedido.campo === ANALISTA[equipe] && valor !== null && !analistasAtivos.includes(valor)) {
    return recusa("valor_fora_do_campo", "Analista fora da equipe ativa.");
  }
  return { ok: true };
}

/** Quantos caracteres do HMAC do IP vão para a trilha: identificam o visitante sem guardar o IP (ADR-0004). */
export const CARACTERES_DO_HASH_NA_TRILHA = 12;

/**
 * Quem fez a edição, como vai para `audit.alteracoes.usuario`: "persona X, IP com hash Y" (`modelo-de-dados.md`).
 * `chaveDoIp` já é o HMAC do IP (`limite.ts`); o IP bruto nunca chega aqui.
 */
export function autorDaEdicao(sessao: Sessao, chaveDoIp: string): string {
  const persona =
    sessao.persona === "hub"
      ? `${NOMES_DAS_PERSONAS.hub} ${sessao.regiao}`
      : NOMES_DAS_PERSONAS[sessao.persona];
  return `persona ${persona}, IP com hash ${chaveDoIp.slice(0, CARACTERES_DO_HASH_NA_TRILHA)}`;
}

/**
 * O `SET` do `UPDATE`, com a chave escrita à mão para cada campo da equipe. O campo já passou pelo `z.enum` de
 * `CAMPOS_EDITAVEIS`, mas o nome da coluna que se escreve nunca sai direto do pedido: é uma das seis chaves daqui.
 */
export function atribuicaoDoCampo(campo: CampoDaEquipe, valor: string | null) {
  switch (campo) {
    case "analistaHub":
      return { analistaHub: valor };
    case "estagioHub":
      return { estagioHub: valor };
    case "obsHub":
      return { obsHub: valor };
    case "analistaCentral":
      return { analistaCentral: valor };
    case "estagioCentral":
      return { estagioCentral: valor };
    case "obsCentral":
      return { obsCentral: valor };
  }
}

// O banco da CRP por qualquer driver: PGlite nos testes, `pg` na aplicação (servidor/banco.ts, ADR-0002).
export type BancoDaAplicacao = BancoDaCrp;

export type ResultadoDaEdicao =
  | { ok: true; versao: number }
  | {
      ok: false;
      motivo: MotivoDaRecusa;
      mensagem: string;
      /** No conflito de versão: o valor e a versão que estão no banco agora, para a pessoa refazer em cima deles. */
      atual?: { valor: string | null; versao: number };
    };

/**
 * Edita um campo de equipe de um protocolo, numa transação como `orv_web`, em nome de `autor` (`autorDaEdicao`).
 * Recusa sem tocar no banco quando a decisão é não; com a decisão sim, a escrita só vale sobre a versão lida, e a
 * trilha entra na mesma transação, pelo gatilho do banco.
 */
export async function editarCampoDaEquipe(
  db: BancoDaAplicacao,
  sessao: Sessao | undefined,
  entrada: unknown,
  autor: string,
): Promise<ResultadoDaEdicao> {
  const lido = esquemaDoPedido.safeParse(entrada);
  if (!lido.success) {
    return { ok: false, motivo: "pedido_invalido", mensagem: "Pedido fora do formato." };
  }
  const pedido = lido.data;
  // As recusas que não dependem do banco saem antes de abrir a transação.
  const campo = autorizarCampo(sessao, pedido.campo);
  if (!campo.ok) return campo;
  const { equipe } = campo;

  const { protocolos, membrosEquipe } = schema;
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    await tx.execute(sql`select set_config('orv.usuario', ${autor}, true)`);
    const [protocolo] = await tx
      .select({ regiao: protocolos.regiao, destino: protocolos.destino })
      .from(protocolos)
      .where(eq(protocolos.protocolo, pedido.protocolo));

    let analistas: string[] = [];
    if (protocolo !== undefined && pedido.campo === ANALISTA[equipe]) {
      const membros = await tx
        .select({ nome: membrosEquipe.nome })
        .from(membrosEquipe)
        .where(
          and(
            eq(membrosEquipe.equipe, equipe),
            eq(membrosEquipe.ativo, true),
            // O hub é por região; a Central não tem região.
            equipe === "hub" ? eq(membrosEquipe.regiao, protocolo.regiao) : undefined,
          ),
        );
      analistas = membros.map((m) => m.nome);
    }

    const decisao = decidirEdicao(sessao, pedido, protocolo, analistas);
    if (!decisao.ok) return decisao;

    const editados = await tx
      .update(protocolos)
      .set(atribuicaoDoCampo(pedido.campo, pedido.valor))
      .where(and(eq(protocolos.protocolo, pedido.protocolo), eq(protocolos.versao, pedido.versao)))
      .returning({ versao: protocolos.versao });
    const [editado] = editados;
    if (editado === undefined) {
      const [atual] = await tx
        .select({ valor: protocolos[pedido.campo], versao: protocolos.versao })
        .from(protocolos)
        .where(eq(protocolos.protocolo, pedido.protocolo));
      return {
        ok: false,
        motivo: "conflito_de_versao",
        mensagem:
          "Outra pessoa alterou este protocolo depois que você abriu a tela. Confira o valor atual e refaça.",
        ...(atual === undefined ? {} : { atual }),
      } as const;
    }
    return { ok: true, versao: editado.versao } as const;
  });
}
