import type { Metadata } from "next";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { FormularioDeSimulacao } from "@/components/simulacao/formulario-de-simulacao";
import { formatarData } from "@/lib/formatos";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { simularAgora } from "./acoes";

export const metadata: Metadata = { title: "Simular" };

// O dia de partida é o da última gravação: a página lê o banco a cada pedido, nunca no build.
export const dynamic = "force-dynamic";

/**
 * A simulação pela tela roda nesta função (#141): 7,7 s no ar, contra 300 s do plano. O limite explícito faz uma
 * simulação travada falhar em um minuto, em vez de segurar a trava da simulação (uma por vez) por cinco.
 */
export const maxDuration = 60;

export default async function Simular() {
  const origem = await origemDosDados(await bancoDaAplicacao());
  const dia = origem.diaDeNegocio;

  return (
    <>
      <CabecalhoDaTela
        titulo="Simular"
        descricao="Roda o motor em modo simulação sobre o extrato do último dia gravado, contra a CRP de agora, e mostra a conferência do que o dia faria, sem gravar nada na CRP."
        origem={origem}
      />
      <div className="mb-6 max-w-prose space-y-2 text-sm text-muted-foreground">
        <p>
          {dia === null
            ? "Ainda não há dia gravado: a simulação precisa do extrato de uma gravação."
            : `A simulação parte do extrato de ${formatarData(dia)}. As edições das equipes desde a gravação entram nela: um protocolo marcado DEVOLVIDO pelo hub e pela Central aparece em "Para devolução".`}
        </p>
        <p>
          Uma simulação por vez, com limite por endereço. A mesma simulação, sem edição nova desde a
          anterior, devolve o resultado guardado, sem rodar o motor de novo.
        </p>
      </div>
      <FormularioDeSimulacao acao={simularAgora} />
    </>
  );
}
