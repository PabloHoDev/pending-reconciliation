/**
 * A restauração do demo na Neon (#140, ADR-0016): o branch `main` (produção) volta ao estado do `seed` pela API.
 *
 * Funções sem disco nem relógio: o `fetch` e a espera chegam por parâmetro, para os testes cobrirem cada resposta da
 * API. Quem roda é `restaurar-demo.ts`, no workflow `restauracao.yml`.
 *
 * A topologia que a restauração supõe: o `seed` é o pai do `main`, e o `main` não tem filhos. Com filhos, a Neon
 * exige guardar o estado anterior num branch novo (`preserve_under_name`) e muda os filhos para ele; toda semana
 * nasceria um branch, até o limite do plano. Por isso a restauração recusa um `main` com filhos, em vez de criar o
 * backup: os previews nascem do `seed` (#138).
 */

export const API_DA_NEON = "https://console.neon.tech/api/v2";

export interface Ramo {
  id: string;
  name: string;
  parent_id?: string | null;
}

interface Operacao {
  id: string;
  status: string;
}

/** A Neon respondeu, mas a restauração não pode seguir: topologia, configuração ou resposta inesperada. */
export class RestauracaoRecusada extends Error {
  override name = "RestauracaoRecusada";
}

export interface OpcoesDaRestauracao {
  projeto: string;
  chave: string;
  alvo?: string;
  fonte?: string;
  buscar?: typeof fetch;
  esperar?: (ms: number) => Promise<void>;
  /** Quanto esperar as operações da Neon terminarem, no total. */
  limiteMs?: number;
  intervaloMs?: number;
  /** Tentativas quando a Neon responde 423 (outra operação no projeto): o pedido não foi aplicado. */
  tentativasSeOcupado?: number;
  avisar?: (mensagem: string) => void;
}

export interface ResultadoDaRestauracao {
  alvo: Ramo;
  fonte: Ramo;
  operacoes: string[];
}

const FINAIS_COM_SUCESSO = new Set(["finished", "skipped"]);
const FINAIS_COM_FALHA = new Set(["failed", "cancelled", "cancelling"]);

/** O ID do projeto vai no caminho da URL: só letras minúsculas, números e hífen. */
const PROJETO_VALIDO = /^[a-z0-9-]{1,64}$/;

/** Os branches que impedem a restauração sem backup: os filhos diretos do alvo. */
export function filhosDe(ramos: readonly Ramo[], alvo: Ramo): Ramo[] {
  return ramos.filter((r) => r.parent_id === alvo.id);
}

export async function restaurarDemo(opcoes: OpcoesDaRestauracao): Promise<ResultadoDaRestauracao> {
  const {
    projeto,
    chave,
    alvo: nomeDoAlvo = "main",
    fonte: nomeDaFonte = "seed",
    buscar = fetch,
    esperar = (ms) => new Promise((ok) => setTimeout(ok, ms)),
    limiteMs = 10 * 60_000,
    intervaloMs = 5_000,
    tentativasSeOcupado = 6,
    avisar = () => {},
  } = opcoes;
  if (!PROJETO_VALIDO.test(projeto)) {
    throw new RestauracaoRecusada("NEON_PROJECT_ID fora do formato da Neon.");
  }
  if (chave.trim() === "") throw new RestauracaoRecusada("Falta a chave da API da Neon.");

  const chamar = async (metodo: "GET" | "POST", caminho: string, corpo?: unknown) => {
    const resposta = await buscar(`${API_DA_NEON}/projects/${projeto}${caminho}`, {
      method: metodo,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${chave.trim()}`,
        ...(corpo === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
      redirect: "error",
    });
    const texto = await resposta.text();
    let json: unknown;
    try {
      json = texto === "" ? undefined : JSON.parse(texto);
    } catch {
      json = undefined;
    }
    return { status: resposta.status, json };
  };
  const motivo = (json: unknown) =>
    typeof json === "object" && json !== null && "message" in json
      ? `: ${String((json as { message: unknown }).message).slice(0, 300)}`
      : "";

  // 1. Os dois branches, pelo nome, e a topologia que a restauração supõe.
  const lista = await chamar("GET", "/branches");
  if (lista.status !== 200) {
    throw new RestauracaoRecusada(
      `A Neon recusou a lista de branches (HTTP ${lista.status})${motivo(lista.json)}.`,
    );
  }
  const ramos = (lista.json as { branches?: Ramo[] } | undefined)?.branches ?? [];
  const alvo = ramos.find((r) => r.name === nomeDoAlvo);
  const fonte = ramos.find((r) => r.name === nomeDaFonte);
  if (!alvo || !fonte) {
    throw new RestauracaoRecusada(
      `O projeto precisa dos branches ${nomeDoAlvo} e ${nomeDaFonte}; achados: ${ramos.map((r) => r.name).join(", ") || "nenhum"}.`,
    );
  }
  if (alvo.id === fonte.id) throw new RestauracaoRecusada("O alvo e a fonte são o mesmo branch.");
  const filhos = filhosDe(ramos, alvo);
  if (filhos.length > 0) {
    throw new RestauracaoRecusada(
      `O ${nomeDoAlvo} tem filhos (${filhos.map((f) => f.name).join(", ")}): a Neon exigiria um branch de backup a ` +
        `cada restauração. Apague-os ou recrie-os a partir do ${nomeDaFonte} (ADR-0016).`,
    );
  }
  if (alvo.parent_id !== fonte.id) {
    avisar(
      `O ${nomeDoAlvo} ainda não é filho do ${nomeDaFonte}: depois desta restauração ele passa a ser (ADR-0016).`,
    );
  }

  // 2. A restauração. O POST não é idempotente: só o 423 (outra operação em curso, nada aplicado) é repetido.
  let pedido = await chamar("POST", `/branches/${alvo.id}/restore`, { source_branch_id: fonte.id });
  for (let i = 0; pedido.status === 423 && i < tentativasSeOcupado; i++) {
    avisar("A Neon está com outra operação no projeto; esperando para pedir de novo.");
    await esperar(intervaloMs);
    pedido = await chamar("POST", `/branches/${alvo.id}/restore`, { source_branch_id: fonte.id });
  }
  if (pedido.status !== 200) {
    throw new RestauracaoRecusada(
      `A Neon recusou a restauração (HTTP ${pedido.status})${motivo(pedido.json)}.`,
    );
  }
  const operacoes = (pedido.json as { operations?: Operacao[] } | undefined)?.operations ?? [];

  // 3. As operações até o fim: antes disso o banco ainda está sendo trocado.
  const pendentes = new Set(
    operacoes.filter((o) => !FINAIS_COM_SUCESSO.has(o.status)).map((o) => o.id),
  );
  let esperado = 0;
  while (pendentes.size > 0) {
    if (esperado >= limiteMs) {
      throw new RestauracaoRecusada(
        `As operações da Neon não terminaram em ${Math.round(limiteMs / 1000)} s: ${[...pendentes].join(", ")}.`,
      );
    }
    await esperar(intervaloMs);
    esperado += intervaloMs;
    for (const id of [...pendentes]) {
      const r = await chamar("GET", `/operations/${encodeURIComponent(id)}`);
      const status = (r.json as { operation?: Operacao } | undefined)?.operation?.status;
      if (r.status !== 200 || status === undefined) continue;
      if (FINAIS_COM_FALHA.has(status)) {
        throw new RestauracaoRecusada(`A operação ${id} da Neon terminou como ${status}.`);
      }
      if (FINAIS_COM_SUCESSO.has(status)) pendentes.delete(id);
    }
  }
  return { alvo, fonte, operacoes: operacoes.map((o) => o.id) };
}
