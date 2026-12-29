import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consultarAba, lerExecucao } from "./execucoes.ts";

/**
 * O Resumo de uma execução que parou antes do funil (#240): a simulação do extrato filtrado, recusada pela trava em
 * 786 ms no ar, mostrava todos os resultados do funil com zero, como se nenhuma linha tivesse passado.
 */

let conexao: ConexaoPGlite;
let id: string;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const { rows } = await conexao.client.query<{ id: string }>(
    `insert into audit.execucoes
       (dia_negocio, modo, situacao, codigo_saida, versao_motor, versao_regras, linhas_extrato, mensagem,
        tempos_ms, iniciada_em, terminada_em)
     values ('2026-03-30', 'simulacao', 'recusada', 2, 'teste', 'teste', 3000,
             'O extrato tem 3000 linhas, abaixo do mínimo de 20000: parece filtrado',
             '{"raw": 87, "leitura": 39, "limpeza": 454, "contrato": 56}',
             '2026-12-29T11:32:54Z', '2026-12-29T11:32:54.786Z')
     returning id::text as id`,
  );
  id = rows[0]!.id;
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("Resumo da execução recusada antes do funil (#240)", () => {
  it("diz que o funil não rodou, sem zeros", async () => {
    const execucao = await lerExecucao(conexao.db, id);
    expect(execucao?.funil).toEqual([]);
    const { linhas } = await consultarAba(conexao.db, execucao!, "resumo", null);
    expect(linhas).toContainEqual(["Funil", "não rodou: a execução parou antes"]);
    // Sem `anomalia` gravada, o volume não foi avaliado: "não" diria que foi e deu normal (#242).
    expect(linhas).toContainEqual(["Volume anômalo", "não avaliado"]);
    expect(linhas.some(([item]) => String(item).startsWith("Funil: "))).toBe(false);
  });

  it("datas, duração e tempos como a tela mostra", async () => {
    const execucao = await lerExecucao(conexao.db, id);
    const { linhas } = await consultarAba(conexao.db, execucao!, "resumo", null);
    expect(linhas).toContainEqual(["Dia de negócio", "30/03/2026"]);
    expect(linhas).toContainEqual(["Início", "29/12/2026, 08:32"]);
    expect(linhas).toContainEqual(["Duração", "786 ms"]);
    expect(
      linhas.filter(([item]) => String(item).startsWith("Tempo")).map(([item]) => item),
    ).toEqual([
      "Tempo (ms): Limpeza da janela de 7 dias",
      "Tempo (ms): Leitura do arquivo",
      "Tempo (ms): Carga do extrato em raw",
      "Tempo (ms): Contrato do extrato",
    ]);
  });
});
