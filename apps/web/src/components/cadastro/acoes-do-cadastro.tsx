"use client";

import type { Equipe } from "@orvalia/db";
import {
  createContext,
  useContext,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import {
  NOMES_DAS_DECISOES,
  type DecisaoDoAviso,
  type PedidoDoCadastro,
  type ResultadoDoCadastro,
} from "@/lib/cadastro";

type Acao = (pedido: PedidoDoCadastro) => Promise<ResultadoDoCadastro>;
type Aviso = { tipo: "ok" | "erro"; texto: string };

/**
 * Manda um pedido ao servidor e guarda a resposta para a tela. A página se refaz pelo `revalidatePath` da ação; aqui
 * fica só a mensagem, para a pessoa saber o que mudou ou por que foi recusado.
 */
function usePedido(acao: Acao, avisarFora?: (aviso: Aviso) => void) {
  const [aviso, setAviso] = useState<Aviso>();
  const [enviando, iniciar] = useTransition();
  const enviar = (pedido: PedidoDoCadastro) =>
    iniciar(async () => {
      const r = await acao(pedido);
      (avisarFora ?? setAviso)({ tipo: r.ok ? "ok" : "erro", texto: r.mensagem });
    });
  return { aviso, enviando, enviar };
}

/** Onde a decisão de um aviso escreve a resposta: fora da linha, que sai da fila quando a decisão dá certo. */
const AvisoDaFila = createContext<((aviso: Aviso) => void) | undefined>(undefined);

/**
 * A fila de avisos de parecido, com uma mensagem só, acima da tabela. Na linha, a mensagem sumiria junto com ela,
 * porque o `revalidatePath` refaz a página sem o aviso decidido.
 */
export function FilaDeDecisoes({ children }: { children: ReactNode }) {
  const [aviso, setAviso] = useState<Aviso>();
  return (
    <AvisoDaFila.Provider value={setAviso}>
      <div className="mb-2">
        <Mensagem aviso={aviso} />
      </div>
      {children}
    </AvisoDaFila.Provider>
  );
}

function Mensagem({ aviso }: { aviso: Aviso | undefined }) {
  return (
    <p
      role="status"
      aria-live="polite"
      className={
        aviso?.tipo === "erro" ? "text-xs text-destructive" : "text-xs text-muted-foreground"
      }
    >
      {aviso?.texto}
    </p>
  );
}

/** RN-13: a decisão sobre um aviso de parecido. "É dele" só aparece quando o parceiro parecido está na carteira. */
export function DecisaoDoAvisoDeParecido({
  nome,
  parceiro,
  podeSerDele,
  acao,
}: {
  nome: string;
  parceiro: string;
  podeSerDele: boolean;
  acao: Acao;
}) {
  const avisar = useContext(AvisoDaFila);
  if (avisar === undefined) throw new Error("A decisão do aviso fica dentro da FilaDeDecisoes.");
  const { enviando, enviar } = usePedido(acao, avisar);
  const decidir = (decisao: DecisaoDoAviso) => enviar({ acao: "decidir_aviso", nome, decisao });
  // O nome acessível começa pelo texto do botão (WCAG 2.5.3) e diz de qual aviso ele é.
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button
        size="sm"
        disabled={enviando || !podeSerDele}
        onClick={() => decidir("e_dele")}
        aria-label={`${NOMES_DAS_DECISOES.e_dele}: ${nome} é de ${parceiro}`}
      >
        {NOMES_DAS_DECISOES.e_dele}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={enviando}
        onClick={() => decidir("nao_e")}
        aria-label={`${NOMES_DAS_DECISOES.nao_e}: ${nome} não é de ${parceiro}`}
      >
        {NOMES_DAS_DECISOES.nao_e}
      </Button>
    </div>
  );
}

const CLASSE_DO_CAMPO =
  "h-8 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** RN-13: troca o analista do hub ou da Central do parceiro. Vale para os protocolos que nascerem depois. */
export function TrocaDeAnalista({
  parceiroId,
  parceiro,
  equipe,
  atualId,
  opcoes,
  acao,
}: {
  parceiroId: number;
  parceiro: string;
  equipe: Equipe;
  atualId: number;
  opcoes: readonly { id: number; nome: string }[];
  acao: Acao;
}) {
  const { aviso, enviando, enviar } = usePedido(acao);
  const [escolhido, setEscolhido] = useState(String(atualId));
  const rotulo = `Analista ${equipe === "hub" ? "do hub" : "da Central"} de ${parceiro}`;
  function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    enviar({ acao: "trocar_analista", parceiroId, equipe, analistaId: Number(escolhido) });
  }
  return (
    <form onSubmit={salvar} className="space-y-1" aria-label={rotulo}>
      <div className="flex items-center gap-1.5">
        <label className="sr-only" htmlFor={`analista-${equipe}-${parceiroId}`}>
          {rotulo}
        </label>
        <select
          id={`analista-${equipe}-${parceiroId}`}
          value={escolhido}
          onChange={(e) => setEscolhido(e.target.value)}
          className={CLASSE_DO_CAMPO}
        >
          {opcoes.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nome}
            </option>
          ))}
        </select>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={enviando || escolhido === String(atualId)}
        >
          Trocar
        </Button>
      </div>
      <Mensagem aviso={aviso} />
    </form>
  );
}

/** RN-13: tira e devolve o parceiro à carteira, ou ativa e inativa o analista. Nada se apaga. */
export function AlternarAtivo({
  pedido,
  ativo,
  rotulo,
  acao,
}: {
  pedido:
    | { acao: "parceiro_na_carteira"; parceiroId: number }
    | { acao: "analista_ativo"; analistaId: number };
  ativo: boolean;
  rotulo: { ativar: string; desativar: string };
  acao: Acao;
}) {
  const { aviso, enviando, enviar } = usePedido(acao);
  return (
    <div className="space-y-1">
      <Button
        size="sm"
        variant={ativo ? "outline" : "default"}
        disabled={enviando}
        onClick={() => enviar({ ...pedido, ativo: !ativo })}
      >
        {ativo ? rotulo.desativar : rotulo.ativar}
      </Button>
      <Mensagem aviso={aviso} />
    </div>
  );
}
