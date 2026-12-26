/**
 * A restauração do demo na Neon (#140, ADR-0016): o branch `main` (produção) volta ao estado do `seed` pela API.
 *
 * Funções sem disco nem relógio: o `fetch` e a espera chegam por parâmetro, para os testes cobrirem cada resposta da
 * API. Quem roda é `restaurar-demo.ts`, no workflow `restauracao.yml`.
 *
 * A mesma API dá às migrations no ar a URL do dono de cada branch, pedida na hora (`urlDoDono`, ADR-0017): nenhuma
 * senha do dono fica guardada nos segredos, só a chave da API.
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

interface Resposta {
  status: number;
  json: unknown;
}

type Chamada = (metodo: "GET" | "POST", caminho: string, corpo?: unknown) => Promise<Resposta>;

/** As chamadas à API de um projeto, com a chave no cabeçalho. A chave nunca entra numa mensagem. */
function clienteDaNeon(projeto: string, chave: string, buscar: typeof fetch): Chamada {
  return async (metodo, caminho, corpo) => {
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
}

/** O motivo que a Neon deu, curto. */
function motivo(json: unknown): string {
  return typeof json === "object" && json !== null && "message" in json
    ? `: ${String((json as { message: unknown }).message).slice(0, 300)}`
    : "";
}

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

  const chamar = clienteDaNeon(projeto, chave, buscar);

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

/** A Neon respondeu, mas a URL do dono não sai: branch que não aparece, configuração ou resposta inesperada. */
export class UrlRecusada extends Error {
  override name = "UrlRecusada";
}

export interface OpcoesDaUrlDoDono {
  projeto: string;
  chave: string;
  /** O nome do branch: `seed`, `main` ou `preview/<branch do git>`. */
  branch: string;
  banco?: string;
  papel?: string;
  buscar?: typeof fetch;
  esperar?: (ms: number) => Promise<void>;
  /**
   * Quanto esperar o branch aparecer. O do preview nasce quando a Vercel avisa a integração do deploy, que pode
   * chegar depois do workflow; o `seed` e o `main` já existem, e a espera é zero.
   */
  limiteMs?: number;
  intervaloMs?: number;
}

/** Nome de branch que vai na busca: o que o git e a integração da Vercel usam, sem espaço nem controle. */
const BRANCH_VALIDO = /^[A-Za-z0-9._/-]{1,200}$/;
/** Nome de banco e de papel do Postgres, como a Neon cria. */
const IDENTIFICADOR_VALIDO = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/**
 * A URL direta (sem o pooler) do dono de um branch, para as migrations (ADR-0017). A Neon a devolve com a senha e com
 * `sslmode=require`. Quem chama a guarda só no ambiente do passo seguinte, mascarada, e nunca a imprime.
 */
export async function urlDoDono(opcoes: OpcoesDaUrlDoDono): Promise<{ ramo: Ramo; url: string }> {
  const {
    projeto,
    chave,
    branch,
    banco = "neondb",
    papel = "neondb_owner",
    buscar = fetch,
    esperar = (ms) => new Promise((ok) => setTimeout(ok, ms)),
    limiteMs = 0,
    intervaloMs = 10_000,
  } = opcoes;
  if (!PROJETO_VALIDO.test(projeto)) {
    throw new UrlRecusada("NEON_PROJECT_ID fora do formato da Neon.");
  }
  if (chave.trim() === "") throw new UrlRecusada("Falta a chave da API da Neon.");
  if (!BRANCH_VALIDO.test(branch)) throw new UrlRecusada("Nome de branch fora do formato.");
  if (!IDENTIFICADOR_VALIDO.test(banco) || !IDENTIFICADOR_VALIDO.test(papel)) {
    throw new UrlRecusada("Banco ou papel fora do formato do Postgres.");
  }
  const chamar = clienteDaNeon(projeto, chave, buscar);

  // 1. O branch pelo nome exato: a busca da Neon acha também os nomes parecidos.
  let ramo: Ramo | undefined;
  for (let esperado = 0; ; esperado += intervaloMs) {
    const lista = await chamar("GET", `/branches?search=${encodeURIComponent(branch)}`);
    if (lista.status !== 200) {
      throw new UrlRecusada(
        `A Neon recusou a lista de branches (HTTP ${lista.status})${motivo(lista.json)}.`,
      );
    }
    const ramos = (lista.json as { branches?: Ramo[] } | undefined)?.branches ?? [];
    ramo = ramos.find((r) => r.name === branch);
    if (ramo !== undefined) break;
    if (esperado >= limiteMs) {
      throw new UrlRecusada(
        limiteMs === 0
          ? `O branch ${branch} não existe no projeto.`
          : `O branch ${branch} não apareceu em ${Math.round(limiteMs / 1000)} s: a integração da Vercel o cria no deploy do preview.`,
      );
    }
    await esperar(intervaloMs);
  }

  // 2. A URL do dono, direta: a Neon recomenda a conexão sem o pooler para mudar o esquema.
  const busca = new URLSearchParams({
    branch_id: ramo.id,
    database_name: banco,
    role_name: papel,
    pooled: "false",
  });
  const resposta = await chamar("GET", `/connection_uri?${busca.toString()}`);
  const url = (resposta.json as { uri?: unknown } | undefined)?.uri;
  if (resposta.status !== 200 || typeof url !== "string" || !/^postgres(ql)?:\/\//.test(url)) {
    throw new UrlRecusada(
      `A Neon não devolveu a URL de ${papel} em ${branch} (HTTP ${resposta.status})${motivo(resposta.json)}.`,
    );
  }
  return { ramo, url };
}
