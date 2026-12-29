import type { Metadata } from "next";
import Link from "next/link";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { formatarData } from "@/lib/formatos";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerDefeitos, NOMES_DOS_DEFEITOS, DEFEITOS } from "@/servidor/defeitos";
import { WORKFLOWS, ACOES_DO_OPERADOR } from "@/servidor/despacho";
import { diaEsperandoConfirmacao } from "@/servidor/execucoes";
import { autorizarOperador } from "@/servidor/operador";
import { lerSessaoDoOperador } from "@/servidor/sessao-do-operador";
import { sairComoOperador } from "./acoes";
import { BotaoDaAcao, FormularioDeDefeito, RemoverDefeito } from "./formularios";

export const metadata: Metadata = { title: "Operador" };

export const dynamic = "force-dynamic";

/** O que a volta do GitHub diz, sem o detalhe do que ele respondeu. */
const RESULTADOS: Record<string, string> = {
  visitante:
    "Você entrou com uma conta do GitHub que não é a do operador: continua como visitante. Nada foi guardado.",
  estado: "O login expirou ou não começou aqui. Tente de novo.",
  github: "O GitHub não confirmou o login. Tente de novo em instantes.",
  configuracao: "O login do operador não está configurado neste ambiente.",
};

export default async function Operador({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parametros = await searchParams;
  const resultado =
    typeof parametros.resultado === "string" ? RESULTADOS[parametros.resultado] : undefined;
  const sessao = await lerSessaoDoOperador();
  const autorizacao = autorizarOperador(sessao, process.env.OPERATOR_GITHUB_ID);

  if (!autorizacao.ok) {
    return (
      <>
        <CabecalhoDaTela
          titulo="Operador"
          descricao="Gravar o dia, avançar o ERP, programar defeitos e restaurar o demo são do operador, o dono do repositório. O login é pelo GitHub, e a conta é conferida pelo ID numérico."
        />
        {resultado ? (
          <p role="alert" className="mb-4 max-w-prose text-sm">
            {resultado}
          </p>
        ) : null}
        <Button asChild>
          {/* Um link comum: a rota guarda o state e o PKCE e manda ao GitHub. */}
          <a href="/operador/entrar">Entrar com GitHub</a>
        </Button>
        <p className="mt-4 max-w-prose text-sm text-muted-foreground">
          Sem login, você continua visitante: vê tudo, roda simulações e pode entrar como uma
          persona para editar.
        </p>
      </>
    );
  }

  const { operador } = autorizacao;
  const banco = await bancoDaAplicacao();
  const defeitos = await lerDefeitos(banco, sessao, process.env.OPERATOR_GITHUB_ID);
  const esperando = await diaEsperandoConfirmacao(banco, defeitos?.diaAtual ?? null);

  return (
    <>
      <CabecalhoDaTela
        titulo="Operador"
        descricao="Cada ação confere a conta no servidor. Gravar, avançar e restaurar disparam os workflows do agendamento, que rodam com o papel do banco de cada passo."
        acoes={
          <div className="flex items-center gap-3 text-sm">
            {operador.avatar ? (
              // Avatar do GitHub, o único domínio de imagem que a CSP libera.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={operador.avatar} alt="" width={28} height={28} className="rounded-full" />
            ) : null}
            <span>{operador.login}</span>
            <form action={sairComoOperador}>
              <Button type="submit" variant="ghost" size="sm">
                Sair
              </Button>
            </form>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="dia" className="space-y-4">
          <h2 id="dia" className="text-lg font-semibold">
            O dia do demo
          </h2>
          {ACOES_DO_OPERADOR.map((acao) => (
            <Card key={acao}>
              <CardHeader>
                <h3 className="font-semibold leading-none">{WORKFLOWS[acao].titulo}</h3>
                <CardDescription>{WORKFLOWS[acao].descricao}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {acao === "gravar" && esperando ? (
                  <div className="space-y-1 rounded-md border border-l-4 border-l-primary bg-muted p-3 text-sm">
                    <p className="font-medium">
                      {formatarData(esperando.dia)} recusado pelo volume fora do normal
                    </p>
                    <p>
                      {esperando.volumes ? `${esperando.volumes}. ` : ""}Se o volume estiver certo,
                      grave com a confirmação até o próximo avanço do ERP (agendamento dos dias
                      úteis, às 06:15 de Brasília). Depois dele, o movimento do dia entra no dia
                      seguinte (ADR-0007).
                    </p>
                    <p>
                      <Link
                        href={`/execucoes/${esperando.execucaoId}`}
                        className="underline underline-offset-4"
                      >
                        Ver a execução recusada
                      </Link>
                    </p>
                  </div>
                ) : null}
                <BotaoDaAcao
                  acao={acao}
                  titulo={WORKFLOWS[acao].titulo}
                  destrutiva={acao === "restaurar"}
                  comMotivo={acao === "gravar"}
                  motivoObrigatorio={acao === "gravar" && esperando !== undefined}
                  {...(acao === "restaurar"
                    ? {
                        confirmacao:
                          "Restaurar o demo apaga as edições de todos os visitantes. Continuar?",
                      }
                    : {})}
                />
              </CardContent>
            </Card>
          ))}
        </section>
        <section aria-labelledby="defeitos" className="space-y-4">
          <h2 id="defeitos" className="text-lg font-semibold">
            Defeitos programados do ERP
          </h2>
          <Card>
            <CardHeader>
              <CardDescription>
                O próximo avanço do dia escolhido exporta o arquivo com o defeito, no lugar do
                sorteio da semente, e o motor tem que recusá-lo. Dia atual do ERP:{" "}
                <strong className="text-foreground">
                  {defeitos?.diaAtual ? formatarData(defeitos.diaAtual) : "—"}
                </strong>
                .
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {defeitos?.diaAtual ? (
                <FormularioDeDefeito
                  minimo={defeitos.diaAtual}
                  defeitos={DEFEITOS.map((d) => ({ valor: d, nome: NOMES_DOS_DEFEITOS[d] }))}
                />
              ) : (
                <p className="text-sm">O ERP ainda não foi simulado.</p>
              )}
              {defeitos && defeitos.programados.length > 0 ? (
                <ul className="divide-y rounded-md border text-sm">
                  {defeitos.programados.map((p) => (
                    <li key={p.dia} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span>
                        <span className="tabular-nums">{formatarData(p.dia)}</span> ·{" "}
                        {NOMES_DOS_DEFEITOS[p.defeito]}
                        {p.futuro ? "" : " · já exportado"}
                      </span>
                      {p.futuro ? <RemoverDefeito dia={p.dia} /> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhum defeito nos últimos 30 dias.</p>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </>
  );
}
