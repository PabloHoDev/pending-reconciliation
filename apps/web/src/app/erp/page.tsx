import type { Metadata } from "next";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { formatarData, formatarDataHora, formatarNumero } from "@/lib/formatos";
import { bancoDaAplicacao } from "@/servidor/banco";
import { consultarCalendario, type DiaDoCalendario } from "@/servidor/erp";

export const metadata: Metadata = { title: "ERP Orvalia" };

export const dynamic = "force-dynamic";

const SITUACOES: Record<string, string> = {
  gravada: "PROCESSADO",
  gravada_com_pendencia_painel: "PROCESSADO*",
  recusada: "RECUSADO",
  erro: "ERRO",
  em_andamento: "EM ANDAMENTO",
  simulada: "SIMULADO",
};

/** As linhas da tabela de sistema legado: cabeçalho em caixa alta, fonte de terminal, bordas simples. */
function LinhaDoDia({ d, atual }: { d: DiaDoCalendario; atual: boolean }) {
  return (
    <tr className={atual ? "bg-[#ffffcc] dark:bg-[#3a3a10]" : undefined}>
      <td className="border border-[#808080] px-2 py-0.5">
        {formatarData(d.dia)}
        {atual ? " ◄" : ""}
      </td>
      <td className="border border-[#808080] px-2 py-0.5">
        {SITUACOES[d.situacao] ?? d.situacao.toUpperCase()}
      </td>
      <td className="border border-[#808080] px-2 py-0.5 text-right tabular-nums">
        {d.linhasDoExtrato === null ? "—" : formatarNumero(d.linhasDoExtrato)}
      </td>
      <td className="border border-[#808080] px-2 py-0.5">{formatarDataHora(d.iniciadaEm)}</td>
      <td className="border border-[#808080] px-2 py-0.5">
        {d.arquivo === null ? (
          <span className="text-[#404040] dark:text-[#a0a0a0]">EXPURGADO</span>
        ) : (
          <a
            href={`/erp/extrato?dia=${d.dia}`}
            className="text-[#0000ee] underline visited:text-[#551a8b] dark:text-[#8ab4f8]"
            download
          >
            {`EXR_${d.dia.replaceAll("-", "")}.csv`}
          </a>
        )}
      </td>
    </tr>
  );
}

export default async function Erp() {
  const calendario = await consultarCalendario(await bancoDaAplicacao());
  const atual = calendario[0];

  return (
    <>
      <CabecalhoDaTela
        titulo="ERP Orvalia"
        descricao="A origem simulada, vista como a CRP a recebe: um extrato em CSV por dia útil. O motor não lê o ERP por dentro, só o arquivo, como numa integração de verdade."
      />
      <section
        aria-labelledby="erp-titulo"
        className="max-w-4xl border-2 border-[#808080] bg-[#c0c0c0] font-mono text-sm text-black shadow-[inset_-1px_-1px_#404040,inset_1px_1px_#ffffff] dark:bg-[#2b2b2b] dark:text-[#d0d0d0]"
      >
        <div className="flex items-center justify-between bg-[#000080] px-2 py-1 text-white">
          <h2 id="erp-titulo" className="font-bold tracking-wide">
            ORVALIA ERP v3.2 · MÓDULO REPASSES · EXR
          </h2>
          <span aria-hidden="true">_ □ ×</span>
        </div>
        <div className="space-y-3 p-3">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            <dt>DIA DE NEGÓCIO ATUAL:</dt>
            <dd className="font-bold">{atual === undefined ? "—" : formatarData(atual.dia)}</dd>
            <dt>LAYOUT DO ARQUIVO:</dt>
            <dd>EXR · CSV ; · UTF-8 · 1 LINHA POR PROTOCOLO</dd>
            <dt>RETENÇÃO NA INTEGRAÇÃO:</dt>
            <dd>7 DIAS ÚTEIS</dd>
          </dl>
          <div className="overflow-x-auto bg-white dark:bg-[#1e1e1e]">
            <table className="w-full border-collapse">
              <caption className="sr-only">Calendário dos extratos enviados à CRP</caption>
              <thead className="bg-[#dcdcdc] dark:bg-[#3a3a3a]">
                <tr>
                  {["DIA", "SITUAÇÃO NA CRP", "LINHAS", "PROCESSADO EM", "ARQUIVO"].map((c) => (
                    <th
                      key={c}
                      scope="col"
                      className="border border-[#808080] px-2 py-0.5 text-left"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calendario.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="border border-[#808080] px-2 py-2">
                      NENHUM EXTRATO ENVIADO. RODE O SEED OU A PRIMEIRA GRAVAÇÃO.
                    </td>
                  </tr>
                ) : (
                  calendario.map((d, i) => <LinhaDoDia key={d.dia} d={d} atual={i === 0} />)
                )}
              </tbody>
            </table>
          </div>
          <p>
            * PROCESSADO COM O PAINEL A ATUALIZAR (RN-10). O DOWNLOAD TEM LIMITE POR ENDEREÇO;
            CAMPOS QUE COMECEM COMO FÓRMULA SAEM COM APÓSTROFO.
          </p>
        </div>
        <div className="border-t border-[#808080] px-2 py-0.5 text-xs">
          F1=AJUDA · F3=SAIR · F5=ATUALIZAR · USUÁRIO: INTEGRACAO_CRP
        </div>
      </section>
      <p className="mt-4 max-w-prose text-sm text-muted-foreground">
        Os defeitos programados (extrato filtrado e extrato velho) são do operador, na{" "}
        <a href="/operador" className="underline underline-offset-4">
          tela do operador
        </a>
        .
      </p>
    </>
  );
}
