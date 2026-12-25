import type { Equipe } from "@orvalia/db";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import {
  AlternarAtivo,
  DecisaoDoAvisoDeParecido,
  FilaDeDecisoes,
  TrocaDeAnalista,
} from "@/components/cadastro/acoes-do-cadastro";
import { CelulaDoProtocolo, Guias } from "@/components/consultas/partes";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ABAS_DO_CADASTRO,
  lerAbaDoCadastro,
  NOMES_DAS_ABAS_DO_CADASTRO,
  NOMES_DAS_EQUIPES,
  NOMES_DAS_TABELAS_DO_CADASTRO,
} from "@/lib/cadastro";
import { formatarData, formatarDataHora, formatarNumero } from "@/lib/formatos";
import { lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import type { Sessao } from "@/lib/personas";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import {
  avisosParaRevisar,
  consultarTrilhaDoCadastro,
  lerAliases,
  lerCarteira,
  lerEquipe,
  type AlteracaoDoCadastro,
  type MembroDaEquipe,
} from "@/servidor/cadastro";
import { lerSessao } from "@/servidor/sessao";
import { alterarCadastro } from "./acoes";

export const metadata: Metadata = { title: "Cadastro" };

export const dynamic = "force-dynamic";

const CAMINHO = "/cadastro";

function AvisoDaPersona({ sessao }: { sessao: Sessao | undefined }) {
  if (sessao?.persona === "gestao") {
    return (
      <p className="mb-4 text-sm text-muted-foreground" role="note">
        Você é a gestão da CRP: decide os avisos, troca analistas e tira ou devolve parceiros e
        analistas. Incluir parceiro ou analista com nome novo é só do operador (RN-13).
      </p>
    );
  }
  return (
    <p className="mb-4 text-sm text-muted-foreground" role="note">
      O cadastro é da gestão da CRP: aqui, só leitura.{" "}
      <Link href="/entrar" className="text-primary underline underline-offset-4">
        Entrar como Gestão da CRP
      </Link>
    </p>
  );
}

function Lista({
  legenda,
  titulos,
  vazio,
  children,
  linhas,
}: {
  legenda: string;
  titulos: string[];
  vazio: string;
  children: ReactNode;
  linhas: number;
}) {
  return (
    <div className="rounded-md border">
      <Table>
        <TableCaption className="sr-only">{legenda}</TableCaption>
        <TableHeader>
          <TableRow>
            {titulos.map((t) => (
              <TableHead key={t}>{t}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {linhas === 0 ? (
            <TableRow>
              <TableCell
                colSpan={titulos.length}
                className="py-8 text-center text-muted-foreground"
              >
                {vazio}
              </TableCell>
            </TableRow>
          ) : (
            children
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const Ativo = ({ ativo, sim, nao }: { ativo: boolean; sim: string; nao: string }) => (
  <Badge variant={ativo ? "secondary" : "outline"}>{ativo ? sim : nao}</Badge>
);

async function Avisos({ gestao }: { gestao: boolean }) {
  const fila = await avisosParaRevisar(await bancoDaAplicacao());
  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">
        {fila.gravacao === null
          ? "Ainda não há gravação: a fila nasce dos avisos da primeira."
          : `Os avisos de parceiro parecido da gravação de ${formatarData(fila.gravacao.dia)}, um por nome, ainda sem decisão. "É dele" registra a grafia como alias do parceiro, e as linhas dela nascem na próxima gravação; "não é" inclui o nome nos parceiros conhecidos de fora, e o aviso não volta (RN-11).`}
      </p>
      <FilaDeDecisoes>
        <Lista
          legenda="Avisos de parceiro parecido para revisar"
          titulos={[
            "Nome no extrato",
            "Parecido com",
            "Similaridade",
            "Linhas",
            "Protocolos",
            ...(gestao ? ["Decisão"] : []),
          ]}
          vazio="Nenhum aviso para revisar."
          linhas={fila.avisos.length}
        >
          {fila.avisos.map((a) => (
            <TableRow key={a.nomeNormalizado}>
              <TableCell className="font-medium">{a.nome}</TableCell>
              <TableCell>
                {a.parceiro}
                {a.parceiroAtivo ? null : (
                  <span className="ml-1 text-xs text-muted-foreground">(fora da carteira)</span>
                )}
              </TableCell>
              <TableCell className="tabular-nums">{formatarNumero(a.similaridade, 3)}</TableCell>
              <TableCell className="tabular-nums">{formatarNumero(a.linhas)}</TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  {a.protocolos.map((p) => (
                    <CelulaDoProtocolo key={p} protocolo={p} />
                  ))}
                </div>
              </TableCell>
              {gestao ? (
                <TableCell>
                  <DecisaoDoAvisoDeParecido
                    nome={a.nome}
                    parceiro={a.parceiro}
                    podeSerDele={a.parceiroAtivo}
                    acao={alterarCadastro}
                  />
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </Lista>
      </FilaDeDecisoes>
    </>
  );
}

function opcoesDoAnalista(equipe: readonly MembroDaEquipe[], tipo: Equipe, regiao: string) {
  return equipe
    .filter((m) => m.equipe === tipo && m.ativo && (tipo === "central" || m.regiao === regiao))
    .map(({ id, nome }) => ({ id, nome }));
}

async function Carteira({ gestao }: { gestao: boolean }) {
  const db = await bancoDaAplicacao();
  const [carteira, equipe] = await Promise.all([lerCarteira(db), lerEquipe(db)]);
  return (
    <Lista
      legenda="Parceiros da carteira"
      titulos={[
        "Parceiro",
        "Região",
        "Cidade do hub",
        "Analista do hub",
        "Analista da Central",
        "No acompanhamento",
        "Na carteira",
      ]}
      vazio="A carteira está vazia: rode a implantação."
      linhas={carteira.length}
    >
      {carteira.map((p) => (
        <TableRow key={p.id}>
          <TableCell>
            <span className="font-medium">{p.nome}</span>
            {p.aliases.length > 0 ? (
              <span className="block text-xs text-muted-foreground">
                Também: {p.aliases.join(", ")}
              </span>
            ) : null}
          </TableCell>
          <TableCell title={p.nomeDaRegiao}>{p.regiao}</TableCell>
          <TableCell>{p.cidadeHub}</TableCell>
          {(["hub", "central"] as const).map((tipo) => (
            <TableCell key={tipo}>
              {gestao && p.ativo ? (
                <TrocaDeAnalista
                  parceiroId={p.id}
                  parceiro={p.nome}
                  equipe={tipo}
                  atualId={tipo === "hub" ? p.analistaHubId : p.analistaCentralId}
                  opcoes={opcoesDoAnalista(equipe, tipo, p.regiao)}
                  acao={alterarCadastro}
                />
              ) : tipo === "hub" ? (
                p.analistaHub
              ) : (
                p.analistaCentral
              )}
            </TableCell>
          ))}
          <TableCell className="tabular-nums">{formatarNumero(p.abertos)}</TableCell>
          <TableCell>
            {gestao ? (
              <AlternarAtivo
                pedido={{ acao: "parceiro_na_carteira", parceiroId: p.id }}
                ativo={p.ativo}
                rotulo={{ ativar: "Devolver à carteira", desativar: "Tirar da carteira" }}
                acao={alterarCadastro}
              />
            ) : (
              <Ativo ativo={p.ativo} sim="Na carteira" nao="Fora" />
            )}
          </TableCell>
        </TableRow>
      ))}
    </Lista>
  );
}

async function EquipeDaCrp({ gestao }: { gestao: boolean }) {
  const equipe = await lerEquipe(await bancoDaAplicacao());
  return (
    <Lista
      legenda="Analistas do hub e da Central"
      titulos={["Analista", "Equipe", "Região", "Responde por", "Situação"]}
      vazio="A equipe está vazia: rode a implantação."
      linhas={equipe.length}
    >
      {equipe.map((m) => (
        <TableRow key={m.id}>
          <TableCell className="font-medium">{m.nome}</TableCell>
          <TableCell>{NOMES_DAS_EQUIPES[m.equipe]}</TableCell>
          <TableCell>{m.regiao ?? "—"}</TableCell>
          <TableCell className="tabular-nums">
            {m.parceiros === 1 ? "1 parceiro" : `${formatarNumero(m.parceiros)} parceiros`}
          </TableCell>
          <TableCell>
            {gestao ? (
              <AlternarAtivo
                pedido={{ acao: "analista_ativo", analistaId: m.id }}
                ativo={m.ativo}
                rotulo={{ ativar: "Ativar", desativar: "Inativar" }}
                acao={alterarCadastro}
              />
            ) : (
              <Ativo ativo={m.ativo} sim="Ativo" nao="Inativo" />
            )}
          </TableCell>
        </TableRow>
      ))}
    </Lista>
  );
}

async function Aliases() {
  const aliases = await lerAliases(await bancoDaAplicacao());
  return (
    <Lista
      legenda="Grafias reconhecidas como de um parceiro da carteira"
      titulos={["Grafia", "Parceiro", "Incluído por", "Em"]}
      vazio='Nenhum alias ainda: eles nascem da decisão "é dele" num aviso de parecido.'
      linhas={aliases.length}
    >
      {aliases.map((a) => (
        <TableRow key={a.id}>
          <TableCell>
            <span className="font-medium">{a.nome}</span>
            <span className="block text-xs text-muted-foreground">{a.nomeNormalizado}</span>
          </TableCell>
          <TableCell>
            {a.parceiro}
            {a.parceiroAtivo ? null : (
              <span className="ml-1 text-xs text-muted-foreground">
                (fora da carteira: o alias não vale)
              </span>
            )}
          </TableCell>
          <TableCell className="text-xs">{a.incluidoPor ?? "Implantação"}</TableCell>
          <TableCell className="text-xs">{formatarDataHora(a.incluidoEm)}</TableCell>
        </TableRow>
      ))}
    </Lista>
  );
}

const COLUNAS_DA_TRILHA: Coluna<AlteracaoDoCadastro>[] = [
  { chave: "em", titulo: "Quando", celula: (l) => formatarDataHora(l.em) },
  {
    chave: "tabela",
    titulo: "O quê",
    celula: (l) => (
      <>
        <Badge variant="outline">{NOMES_DAS_TABELAS_DO_CADASTRO[l.tabela]}</Badge>{" "}
        <span className="font-medium">{l.nome}</span>
      </>
    ),
  },
  {
    chave: "mudanca",
    titulo: "Mudança",
    celula: (l) =>
      l.operacao === "inclusao" ? (
        "Inclusão"
      ) : (
        <ul className="text-xs">
          {l.mudancas.map((m) => (
            <li key={m.campo}>
              {m.campo}: {m.antes} → {m.depois}
            </li>
          ))}
        </ul>
      ),
  },
  { chave: "usuario", titulo: "Quem", celula: (l) => <span className="text-xs">{l.usuario}</span> },
];

async function Trilha({ parametros }: { parametros: ParametrosDaUrl }) {
  const paginacao = lerPaginacao(parametros);
  const pagina = await consultarTrilhaDoCadastro(await bancoDaAplicacao(), paginacao);
  return (
    <TabelaPaginada
      legenda="Trilha do cadastro: cada inclusão e alteração da gestão"
      colunas={COLUNAS_DA_TRILHA}
      linhas={pagina.linhas}
      chaveDaLinha={(l) => l.id}
      total={pagina.total}
      paginacao={paginacao}
      caminho={CAMINHO}
      parametros={{
        aba: "trilha",
        ...(lerParametro(parametros, "tamanho") === undefined
          ? {}
          : { tamanho: String(paginacao.tamanho) }),
      }}
      vazio="Nenhuma alteração da gestão ainda. O cadastro da implantação não passa pela trilha."
    />
  );
}

export default async function Cadastro({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const aba = lerAbaDoCadastro(parametros);
  const [sessao, origem] = await Promise.all([
    lerSessao(),
    bancoDaAplicacao().then(origemDosDados),
  ]);
  const gestao = sessao?.persona === "gestao";

  return (
    <>
      <CabecalhoDaTela
        titulo="Cadastro"
        descricao="RN-13: a carteira, a equipe e os parceiros conhecidos são mantidos pela gestão da CRP. Cada mudança vale a partir da próxima gravação e vai para a trilha do cadastro, com quem fez e quando."
        origem={origem}
      />
      <AvisoDaPersona sessao={sessao} />
      <Guias
        rotulo="Parte do cadastro"
        caminho={CAMINHO}
        chave="aba"
        atual={aba === "avisos" ? undefined : aba}
        filtros={{}}
        guias={ABAS_DO_CADASTRO.map((a) => ({
          valor: a === "avisos" ? undefined : a,
          titulo: NOMES_DAS_ABAS_DO_CADASTRO[a],
        }))}
      />
      {aba === "avisos" ? <Avisos gestao={gestao} /> : null}
      {aba === "carteira" ? <Carteira gestao={gestao} /> : null}
      {aba === "equipe" ? <EquipeDaCrp gestao={gestao} /> : null}
      {aba === "aliases" ? <Aliases /> : null}
      {aba === "trilha" ? <Trilha parametros={parametros} /> : null}
    </>
  );
}
