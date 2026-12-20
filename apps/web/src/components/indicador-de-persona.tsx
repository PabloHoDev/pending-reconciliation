import { UserRound } from "lucide-react";
import Link from "next/link";
import { sair } from "@/app/entrar/acoes";
import { Button } from "@/components/ui/button";
import { NOMES_DAS_PERSONAS } from "@/lib/personas";
import { lerSessao } from "@/servidor/sessao";

/** Quem está usando o sistema agora, com o atalho para trocar de persona ou sair. */
export async function IndicadorDePersona() {
  const sessao = await lerSessao();
  if (sessao === undefined) {
    return (
      <Button variant="outline" size="sm" asChild>
        <Link href="/entrar">
          <UserRound aria-hidden />
          Visitante · entrar
        </Link>
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-1">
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
