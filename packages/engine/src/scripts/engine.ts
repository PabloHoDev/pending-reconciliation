/**
 * `npm run engine -- --date 2026-01-05 --mode simulacao`
 *
 * Roda o motor sobre o extrato do dia (`EXR_AAAAMMDD.csv`, por padrão em `data/raw/synth/extratos/`) no banco do
 * ambiente, aberto por `abrirBanco()` (ADR-0002). `--mode gravacao` grava o dia na CRP; o padrão é a simulação
 * (seção 4). Sai com 0 (simulada ou gravada), 1 (erro), 2 (recusada pelas travas), 3 (gravada, mas o painel não
 * foi atualizado, RN-10: `npm run painel` refaz o refresh) ou 4 (recusada porque o volume saiu do normal, #109).
 *
 * `--confirmar-anomalia "<quem confirma e por quê>"` grava o dia mesmo com o volume fora do normal e registra a
 * confirmação em `audit.execucoes.anomalia_confirmada_por` (ADR-0007). Só vale com `--mode gravacao`.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { abrirBanco } from "@orvalia/db/client";
import { mensagemDoErro } from "../erros.ts";
import { CODIGOS_DE_SAIDA, gravar, simular } from "../execucao.ts";

const PASTA_PADRAO = fileURLToPath(new URL("../../../../data/raw/synth/extratos", import.meta.url));

const { values } = parseArgs({
  options: {
    date: { type: "string" },
    mode: { type: "string", default: "simulacao" },
    in: { type: "string", default: PASTA_PADRAO },
    "confirmar-anomalia": { type: "string" },
  },
  strict: true,
});

function sair(mensagem: string, codigo: number): never {
  console.error(mensagem);
  process.exit(codigo);
}

const dia = values.date ?? "";
if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) sair("--date é obrigatório, no formato AAAA-MM-DD", 1);
if (values.mode !== "simulacao" && values.mode !== "gravacao") {
  sair(`--mode precisa ser simulacao ou gravacao, veio "${values.mode}"`, 1);
}

const confirmacao = values["confirmar-anomalia"];
if (confirmacao !== undefined) {
  if (values.mode !== "gravacao") sair("--confirmar-anomalia só vale com --mode gravacao", 1);
  if (confirmacao.trim() === "")
    sair("--confirmar-anomalia precisa dizer quem confirma e por quê", 1);
}

const arquivo = `EXR_${dia.replaceAll("-", "")}.csv`;
let texto: string;
try {
  texto = await readFile(join(values.in, arquivo), "utf8");
} catch {
  sair(`Não achei ${arquivo} em ${values.in}. Rode \`npm run synth\` para o período.`, 1);
}

const conexao = await abrirBanco();
try {
  const entrada = {
    dia,
    arquivo,
    texto,
    ...(confirmacao === undefined ? {} : { confirmacaoDeAnomalia: confirmacao }),
  };
  const r =
    values.mode === "gravacao"
      ? await gravar(conexao.db, entrada)
      : await simular(conexao.db, entrada);
  const total = Object.values(r.temposMs).reduce((s, t) => s + t, 0);
  console.log(
    `Execução ${r.execucaoId} (${dia}, ${r.modo === "gravacao" ? "gravação" : "simulação"}): ${r.situacao}.`,
  );
  if (r.mensagem) console.log(r.mensagem);
  if (r.tentativas > 1) {
    console.log(
      `Gravado na tentativa ${r.tentativas}: as equipes editaram a CRP durante a execução (ADR-0009).`,
    );
  }
  if (r.funil) {
    const descartes = Object.entries(r.funil.contagem)
      .filter(([resultado, n]) => resultado !== "novo" && n > 0)
      .map(([resultado, n]) => `  ${resultado}: ${n}`);
    console.log(
      [
        `${r.contagens["linhas"]} linhas, ${r.contagens["linhas_com_problema"]} com problema de qualidade.`,
        `Novos: ${r.contagens["novos"]}. Aviso de ano sem base: ${r.contagens["avisos_ano_sem_base"]}.`,
        "Descartados por motivo:",
        ...descartes,
      ].join("\n"),
    );
  }
  if (r.estados) {
    const c = r.estados.contagem;
    console.log(
      [
        `Protocolos da CRP no extrato: ${c.noExtrato}. Área ou status atualizados: ${c.atualizados}.`,
        `Concluídos hoje: ${c.concluidos}. Para o arquivo: ${c.paraArquivo}. Para devolução: ${c.paraDevolucao}` +
          ` (DEVOLVIDO em um estágio só: ${c.devolucaoParcial}).`,
        `Reabertos: ${c.reabertos}. Repetidos no extrato: ${r.estados.avisos.repetido.length}.` +
          ` Com quebra de regra: ${c.quebras}.`,
      ].join("\n"),
    );
  }
  if (r.situacao === "gravada" || r.situacao === "gravada_com_pendencia_painel") {
    console.log(
      `Gravado na CRP: ${r.contagens["gravados_novos"]} protocolos novos e ` +
        `${r.contagens["gravadas_mudancas"]} com mudança, conferidos no banco.`,
    );
  }
  if (r.situacao === "gravada_com_pendencia_painel") {
    console.log("Para pôr o painel em dia e fechar a pendência, rode `npm run painel` (RN-10).");
  }
  console.log(`${(total / 1000).toFixed(1)} s (${JSON.stringify(r.temposMs)}).`);
  if (r.codigoSaida === CODIGOS_DE_SAIDA.recusada_por_anomalia) {
    console.log(
      'Confira o volume na conferência da execução. Para gravar mesmo assim: --confirmar-anomalia "<quem e por quê>".',
    );
  }
  process.exitCode = r.codigoSaida;
} catch (e) {
  // A causa, sem os parâmetros da consulta (#101): é isso que vai para o log do agendamento.
  console.error(`A execução terminou com erro: ${mensagemDoErro(e)}`);
  process.exitCode = 1;
} finally {
  await conexao.fechar();
}
