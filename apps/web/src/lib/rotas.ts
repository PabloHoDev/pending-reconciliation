/**
 * As telas de `docs/telas.md`, seção 2, na ordem da navegação. `pronta` diz se a rota já existe: a navegação mostra
 * as que ainda não existem como "em breve", sem link, e cada PR da Etapa 6 liga a sua.
 */
export interface Rota {
  href: string;
  titulo: string;
  grupo: "Visão geral" | "Operação" | "Consulta" | "Projeto";
  pronta: boolean;
}

export const ROTAS: readonly Rota[] = [
  { href: "/", titulo: "Início", grupo: "Visão geral", pronta: true },
  { href: "/painel", titulo: "Painel CRP", grupo: "Visão geral", pronta: false },
  { href: "/acompanhamento", titulo: "Acompanhamento", grupo: "Operação", pronta: false },
  { href: "/execucoes", titulo: "Execuções", grupo: "Operação", pronta: false },
  { href: "/execucoes/simular", titulo: "Simular", grupo: "Operação", pronta: false },
  { href: "/cadastro", titulo: "Cadastro", grupo: "Operação", pronta: false },
  { href: "/arquivo", titulo: "Arquivo", grupo: "Consulta", pronta: false },
  { href: "/devolucoes", titulo: "Devoluções", grupo: "Consulta", pronta: false },
  { href: "/quebras-de-regra", titulo: "Quebras de regra", grupo: "Consulta", pronta: false },
  { href: "/auditoria", titulo: "Auditoria", grupo: "Consulta", pronta: false },
  { href: "/erp", titulo: "ERP Orvalia", grupo: "Projeto", pronta: false },
  { href: "/sobre", titulo: "Sobre o projeto", grupo: "Projeto", pronta: false },
];

/** A rota da navegação que corresponde ao caminho atual: a mais específica (`/execucoes/simular` antes de `/execucoes`). */
export function rotaAtiva(caminho: string): Rota | undefined {
  return [...ROTAS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((r) =>
      r.href === "/" ? caminho === "/" : caminho === r.href || caminho.startsWith(`${r.href}/`),
    );
}
