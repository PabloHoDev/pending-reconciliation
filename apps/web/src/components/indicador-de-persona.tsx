import { UserRound } from "lucide-react";
import Link from "next/link";
import { sair } from "@/app/entrar/acoes";
import { Button } from "@/components/ui/button";
import { NOMES_DAS_PERSONAS } from "@/lib/personas";
import { autorizarOperador } from "@/servidor/operador";
import { lerSessao } from "@/servidor/sessao";
import { lerSessaoDoOperador } from "@/servidor/sessao-do-operador";

/** Quem está usando o sistema agora, com o atalho para trocar de persona ou sair. */
export async function IndicadorDePersona() {
  const sessao = await lerSessao();
  const operador = autorizarOperador(await lerSessaoDoOperador(), process.env.OPERATOR_GITHUB_ID);
  const atalhoDoOperador = operador.ok ? (
    <Button variant="ghost" size="sm" asChild>
      <Link href="/operador" title="Ações do operador">
        Operador · {operador.operador.login}
      </Link>
    </Button>
  ) : null;
  if (sessao === undefined) {
    return (
      <div className="flex items-center gap-1">
        {atalhoDoOperador}
        <Button variant="outline" size="sm" asChild>
          <Link href="/entrar">
            <UserRound aria-hidden />
            Visitante · entrar
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      {atalhoDoOperador}
      <Button variant="outline" size="sm" asChild>
        <Link href="/entrar" title="Trocar de persona">
          <UserRound aria-hidden />
          {NOMES_DAS_PERSONAS[sessao.persona]}
          {sessao.persona === "hub" ? ` · ${sessao.regiao}` : ""}
        </Link>
      </Button>
      <form action={sair}>
        <Button type="submit" variant="ghost" size="sm">
          Sair
        </Button>
      </form>
    </div>
  );
}
