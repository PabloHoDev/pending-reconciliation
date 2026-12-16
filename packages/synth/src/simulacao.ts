import { criarAleatorio } from "./aleatorio.ts";
import { anomaliaDoDia, aplicarDefeitosDeLinha, defeitoDoDia, filtrarExtrato } from "./defeitos.ts";
import { avancarDia, iniciarErp, type Erp, type EventosDoDia } from "./erp.ts";
import { criarExportador, nomeDoArquivo, paraCsv } from "./extrato.ts";
import { avaliarExtrato, criarContexto, funilVazio, type Gabarito } from "./gabarito.ts";
import type { Mundo } from "./mundo.ts";

export interface DiaSimulado {
  dia: string;
  /** Nome do arquivo entregue ao motor (`EXR_20260203.csv`). */
  arquivo: string;
  /** O extrato do dia, como o ERP exportou: com os defeitos de propósito. */
  csv: string;
  gabarito: Gabarito;
  /** O que mudou no ERP hoje, antes da exportação. */
  eventos: EventosDoDia;
}

export interface Simulacao {
  erp: Erp;
  /**
   * Protocolos da carteira que já estavam na CRP antes do primeiro dia: a carga inicial, vinda das planilhas
   * antigas. Para o funil, eles já estão em algum destino (RN-01, item 5).
   */
  cargaInicial: string[];
  /** Simula o próximo dia útil e devolve o extrato e o gabarito dele. */
  avancar(): DiaSimulado;
}

/**
 * Junta o ERP, o extrato, os defeitos e o gabarito. Cada extrato sorteia na própria sequência
 * (`extrato/<dia>`), separada da do ERP: mudar um defeito não muda o ERP.
 */
export function criarSimulacao(mundo: Mundo, inicio: string): Simulacao {
  const erp = iniciarErp(mundo, inicio);
  const contexto = criarContexto(mundo, new Set());
  const carteira = contexto.carteira;
  const cargaInicial = [...erp.repasses.values()]
    .filter((r) => carteira.has(r.parceiro))
    .map((r) => r.protocolo);
  const conhecidos = new Set(cargaInicial);
  const contextoDoDia = { ...contexto, conhecidos };
  const exportar = criarExportador(mundo);
  let anterior: { csv: string; linhas: number } | null = null;

  const avancar = (): DiaSimulado => {
    const eventos = avancarDia(erp);
    const { dia } = eventos;
    const arquivo = nomeDoArquivo(dia);
    const a = criarAleatorio(mundo.semente, `extrato/${dia}`);
    const linhas = exportar(erp);
    const trava = defeitoDoDia(mundo.semente, dia);

    // Dia travado: o motor recusa o arquivo, nada entra na CRP e os novos de hoje ficam para o próximo extrato.
    if (trava === "extrato_velho" && anterior !== null) {
      const velho = anterior;
      return {
        dia,
        arquivo,
        csv: velho.csv,
        eventos,
        gabarito: diaTravado(dia, arquivo, velho.linhas, trava),
      };
    }
    if (trava === "extrato_filtrado") {
      const filtradas = filtrarExtrato(a.derivar("filtro"), linhas);
      const csv = paraCsv(filtradas);
      anterior = { csv, linhas: filtradas.length };
      return {
        dia,
        arquivo,
        csv,
        eventos,
        gabarito: diaTravado(dia, arquivo, filtradas.length, trava),
      };
    }

    const comDefeitos = aplicarDefeitosDeLinha(a.derivar("defeitos"), linhas, carteira);
    const gabarito: Gabarito = {
      ...avaliarExtrato(dia, arquivo, comDefeitos.linhas, comDefeitos.defeitos, contextoDoDia),
      anomalia: anomaliaDoDia(mundo.semente, dia),
    };
    for (const protocolo of gabarito.novos) conhecidos.add(protocolo);
    const csv = paraCsv(comDefeitos.linhas);
    anterior = { csv, linhas: comDefeitos.linhas.length };
    return { dia, arquivo, csv, eventos, gabarito };
  };

  return { erp, cargaInicial, avancar };
}

function diaTravado(
  dia: string,
  arquivo: string,
  linhas: number,
  trava: NonNullable<Gabarito["trava"]>,
): Gabarito {
  return {
    dia,
    arquivo,
    linhas,
    trava,
    anomalia: null,
    defeitos: [],
    funil: funilVazio(),
    novos: [],
    avisos: { parceiroParecido: [], anoSemBase: [] },
  };
}
