import { describe, expect, it } from "vitest";
import {
  atualizarEstados,
  ESTAGIOS_DO_ARQUIVO,
  estagioHubDoArquivo,
  type EstadoDoProtocolo,
} from "./estados.ts";
import type { LinhaTipada } from "./extrato.ts";

const DIA = "2026-02-10";

const protocolo = (extra: Partial<EstadoDoProtocolo> = {}): EstadoDoProtocolo => ({
  protocolo: "RP-2026-0000001",
  destino: "acompanhamento",
  base: "2026",
  area: "TRIAGEM_FINANCEIRA",
  status: "ABERTO",
  dataConclusao: null,
  estagioHub: null,
  estagioCentral: null,
  ...extra,
});

const linha = (extra: Partial<LinhaTipada> = {}): LinhaTipada => ({
  linha: 1,
  protocolo: "RP-2026-0000001",
  parceiro: "Transluz Cargas Ltda.",
  parceiroNormalizado: "TRANSLUZ CARGAS LTDA",
  area: "TRIAGEM_FINANCEIRA",
  status: "ABERTO",
  valorCentavos: 81240,
  dataDeposito: "2026-02-03",
  dataEntrada: "2026-02-05",
  problemas: [],
  ...extra,
});

const um = (antes: Partial<EstadoDoProtocolo>, ...linhas: Partial<LinhaTipada>[]) =>
  atualizarEstados([protocolo(antes)], linhas.map(linha), DIA);

describe("atualizarEstados · área e status", () => {
  it("RN-03: o extrato troca área e status diferentes", () => {
    const r = um({}, { area: "AUDITORIA", status: "CONTESTADO" });
    expect(r.mudancas).toHaveLength(1);
    expect(r.mudancas[0]).toMatchObject({
      depois: { area: "AUDITORIA", status: "CONTESTADO" },
      faseAntes: "TRIAGEM_FINANCEIRA",
      faseDepois: "EM_AUDITORIA",
      campos: ["area", "status"],
    });
    expect(r.contagem).toMatchObject({ noExtrato: 1, atualizados: 1 });
  });

  it("RN-03: valor igual não é mudança", () => {
    const r = um({}, {});
    expect(r.mudancas).toEqual([]);
    expect(r.contagem).toMatchObject({ noExtrato: 1, atualizados: 0 });
  });

  it("RN-03: protocolo fora do extrato fica como está", () => {
    const r = um({}, { protocolo: "RP-2026-0000002", area: "AUDITORIA" });
    expect(r.mudancas).toEqual([]);
    expect(r.contagem.noExtrato).toBe(0);
  });

  it("RN-03: atualiza em todos os destinos, inclusive arquivo e devoluções", () => {
    const r = atualizarEstados(
      [
        protocolo({
          protocolo: "A",
          destino: "arquivo",
          area: "CONTAS_A_PAGAR",
          dataConclusao: "2026-01-02",
        }),
        protocolo({ protocolo: "D", destino: "devolucao" }),
      ],
      [
        linha({ linha: 1, protocolo: "A", area: "CONFERENCIA_FISCAL" }),
        linha({ linha: 2, protocolo: "D", area: "APOIO_RELACIONAMENTO" }),
      ],
      DIA,
    );
    expect(r.mudancas.map((m) => [m.protocolo, m.depois.area])).toEqual([
      ["A", "CONFERENCIA_FISCAL"],
      ["D", "APOIO_RELACIONAMENTO"],
    ]);
  });

  it("RN-03 e RN-08: vazio nunca apaga, e a linha em branco vira quebra de regra", () => {
    const r = um({}, { linha: 7, area: null, status: null });
    expect(r.mudancas).toEqual([]);
    expect(r.quebras).toEqual([
      { protocolo: "RP-2026-0000001", campo: "area", origem: "extrato", linha: 7 },
      { protocolo: "RP-2026-0000001", campo: "status", origem: "extrato", linha: 7 },
    ]);
    expect(r.contagem.quebras).toBe(1);
  });

  it("RN-03: repetido no extrato atualiza em todas as ocorrências, na ordem do arquivo, com aviso", () => {
    const r = um({}, { linha: 3, area: "AUDITORIA" }, { linha: 9, area: null, status: "RECUSADO" });
    expect(r.mudancas[0]?.depois).toMatchObject({ area: "AUDITORIA", status: "RECUSADO" });
    expect(r.avisos.repetido).toEqual([{ protocolo: "RP-2026-0000001", linha: 3, linhas: [3, 9] }]);
  });

  it("RN-03: uma linha sem protocolo não alcança ninguém", () => {
    const r = um({}, { protocolo: null, area: "AUDITORIA" });
    expect(r.mudancas).toEqual([]);
  });
});

describe("atualizarEstados · quebra de regra", () => {
  it("RN-08: campo em branco na CRP é apontado e nunca preenchido pelo motor", () => {
    const r = um({ area: null }, { protocolo: "outro" });
    expect(r.quebras).toEqual([
      { protocolo: "RP-2026-0000001", campo: "area", origem: "crp", linha: null },
    ]);
    expect(r.mudancas).toEqual([]);
  });

  it("RN-08: o extrato preenche o que estava em branco, e a quebra some", () => {
    const r = um({ status: null }, { status: "RECUSADO" });
    expect(r.quebras).toEqual([]);
    expect(r.mudancas[0]?.depois.status).toBe("RECUSADO");
  });
});

describe("atualizarEstados · conclusão e arquivo", () => {
  it("RN-05 e RN-06: concluído hoje ganha a data do dia e vai para o arquivo na mesma execução", () => {
    const r = um({}, { area: "CONFERENCIA_PAGAMENTOS", status: "ABERTO" });
    expect(r.mudancas[0]).toMatchObject({
      faseDepois: "CONCLUIDO",
      depois: {
        destino: "arquivo",
        dataConclusao: DIA,
        estagioHub: ESTAGIOS_DO_ARQUIVO.dossieEnviado,
        estagioCentral: ESTAGIOS_DO_ARQUIVO.finalizado,
      },
      campos: ["area", "dataConclusao", "destino", "estagioHub", "estagioCentral"],
    });
    expect(r.contagem).toMatchObject({ concluidos: 1, paraArquivo: 1 });
  });

  it("RN-06: relacionamento encerrado ou contestado vai com estorno ao parceiro", () => {
    expect(estagioHubDoArquivo("RELACIONAMENTO_PARCEIRO", "ENCERRADO")).toBe("ESTORNO AO PARCEIRO");
    expect(estagioHubDoArquivo("APOIO_RELACIONAMENTO", "CONTESTADO")).toBe("ESTORNO AO PARCEIRO");
    expect(estagioHubDoArquivo("CONTAS_A_PAGAR", "ENCERRADO")).toBe("DOSSIÊ ENVIADO");
    const r = um({}, { area: "RELACIONAMENTO_PARCEIRO", status: "ENCERRADO" });
    expect(r.mudancas[0]?.depois.estagioHub).toBe("ESTORNO AO PARCEIRO");
  });

  it("RN-02: a base antiga também atualiza e manda os concluídos para o arquivo", () => {
    const r = um(
      { base: "2024_2025" },
      { area: "CONFERENCIA_FISCAL", status: "ENCERRADO", dataDeposito: "2025-11-03" },
    );
    expect(r.mudancas[0]?.depois).toMatchObject({ destino: "arquivo", dataConclusao: DIA });
  });

  it("RN-05: reaberto fora do arquivo perde a data, com aviso", () => {
    const r = um(
      {
        destino: "devolucao",
        area: "CONTAS_A_PAGAR",
        status: "ENCERRADO",
        dataConclusao: "2026-02-02",
      },
      { area: "AUDITORIA", status: "ABERTO" },
    );
    expect(r.mudancas[0]?.depois.dataConclusao).toBeNull();
    expect(r.avisos.reaberto).toEqual([
      {
        protocolo: "RP-2026-0000001",
        linha: 1,
        destino: "devolucao",
        dataConclusao: "2026-02-02",
      },
    ]);
    expect(r.contagem.reabertos).toBe(1);
  });

  it("RN-06: reaberto que já está no arquivo só gera aviso: fica lá, com a data", () => {
    const r = um(
      {
        destino: "arquivo",
        area: "CONTAS_A_PAGAR",
        status: "ENCERRADO",
        dataConclusao: "2026-02-02",
      },
      { area: "AUDITORIA", status: "ABERTO" },
    );
    expect(r.mudancas[0]?.depois).toMatchObject({
      destino: "arquivo",
      dataConclusao: "2026-02-02",
    });
    expect(r.mudancas[0]?.campos).toEqual(["area", "status"]);
    expect(r.avisos.reaberto).toHaveLength(1);
  });

  it("RN-05: quem já era concluído mantém a data que tinha", () => {
    const r = um(
      {
        destino: "devolucao",
        area: "CONTAS_A_PAGAR",
        status: "ENCERRADO",
        dataConclusao: "2026-02-02",
      },
      { area: "CONFERENCIA_FISCAL", status: "ENCERRADO" },
    );
    expect(r.mudancas[0]?.depois.dataConclusao).toBe("2026-02-02");
    expect(r.contagem.concluidos).toBe(0);
  });
});

describe("atualizarEstados · devoluções", () => {
  it("RN-07: DEVOLVIDO nos dois estágios vai para devoluções, mesmo aberto", () => {
    const r = um({ estagioHub: "DEVOLVIDO", estagioCentral: "devolvido " }, {});
    expect(r.mudancas[0]).toMatchObject({ depois: { destino: "devolucao" }, campos: ["destino"] });
    expect(r.contagem.paraDevolucao).toBe(1);
  });

  it("RN-07: roda antes do arquivo: o concluído devolvido não vai para o arquivo", () => {
    const r = um(
      { estagioHub: "DEVOLVIDO", estagioCentral: "DEVOLVIDO" },
      { area: "CONTAS_A_PAGAR", status: "ENCERRADO" },
    );
    expect(r.mudancas[0]?.depois).toMatchObject({
      destino: "devolucao",
      dataConclusao: DIA,
      estagioHub: "DEVOLVIDO",
      estagioCentral: "DEVOLVIDO",
    });
    expect(r.contagem).toMatchObject({ paraDevolucao: 1, paraArquivo: 0, concluidos: 1 });
  });

  it("RN-07: DEVOLVIDO em um estágio só fica onde está e só entra na contagem", () => {
    const r = um({ estagioHub: "DEVOLVIDO" }, {});
    expect(r.mudancas).toEqual([]);
    expect(r.contagem.devolucaoParcial).toBe(1);
  });

  it("RN-07: só o acompanhamento vai para devoluções", () => {
    const r = um(
      {
        destino: "arquivo",
        area: "CONTAS_A_PAGAR",
        status: "ENCERRADO",
        dataConclusao: "2026-02-02",
        estagioHub: "DEVOLVIDO",
        estagioCentral: "DEVOLVIDO",
      },
      { area: "CONTAS_A_PAGAR", status: "ENCERRADO" },
    );
    expect(r.mudancas).toEqual([]);
    expect(r.contagem.paraDevolucao).toBe(0);
  });
});

describe("atualizarEstados · o resultado", () => {
  it("é idempotente: aplicar de novo sobre o estado de depois não muda nada", () => {
    const protocolos = [
      protocolo({ protocolo: "A" }),
      protocolo({ protocolo: "B", estagioHub: "DEVOLVIDO", estagioCentral: "DEVOLVIDO" }),
      protocolo({
        protocolo: "C",
        destino: "devolucao",
        area: "CONTAS_A_PAGAR",
        status: "ENCERRADO",
        dataConclusao: "2026-02-01",
      }),
    ];
    const linhas = [
      linha({ linha: 1, protocolo: "A", area: "CONTAS_A_PAGAR" }),
      linha({ linha: 2, protocolo: "C", area: "AUDITORIA" }),
    ];
    const primeira = atualizarEstados(protocolos, linhas, DIA);
    const depois = protocolos.map(
      (p) => primeira.mudancas.find((m) => m.protocolo === p.protocolo)?.depois ?? p,
    );
    expect(atualizarEstados(depois, linhas, DIA).mudancas).toEqual([]);
  });

  it("não altera os objetos de entrada", () => {
    const entrada = protocolo();
    const copia = { ...entrada };
    atualizarEstados([entrada], [linha({ area: "CONTAS_A_PAGAR" })], DIA);
    expect(entrada).toEqual(copia);
  });
});
