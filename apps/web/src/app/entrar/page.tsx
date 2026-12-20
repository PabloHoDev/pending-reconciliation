import type { Metadata } from "next";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { NOMES_DAS_PERSONAS } from "@/lib/personas";
import { lerSessao } from "@/servidor/sessao";
import { FormularioDeEntrada } from "./formulario";

export const metadata: Metadata = { title: "Entrar como persona" };

export default async function Entrar() {
  const sessao = await lerSessao();
  return (
    <>
      <CabecalhoDaTela
        titulo="Entrar como persona"
        descricao="Escolha quem você quer ser no sistema da CRP. Sem persona, você é visitante: vê tudo e roda simulações, mas não edita."
      />
      {sessao ? (
        <p className="mb-6 text-sm text-muted-foreground" role="status">
          Você está como{" "}
          <strong className="text-foreground">
            {NOMES_DAS_PERSONAS[sessao.persona]}
            {sessao.persona === "hub" ? ` · ${sessao.regiao}` : ""}
          </strong>
          . Escolher outra troca a sessão.
        </p>
      ) : null}
      <FormularioDeEntrada />
    </>
  );
}
