import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatarNumero } from "@/lib/formatos";
import { lerPaginacao } from "@/lib/paginacao";
import { TabelaPaginada, type Coluna } from "./tabela-paginada.tsx";

interface Linha {
  protocolo: string;
  valor: number;
}

const colunas: Coluna<Linha>[] = [
  { chave: "protocolo", titulo: "Protocolo", celula: (l) => l.protocolo },
  { chave: "valor", titulo: "Valor", celula: (l) => formatarNumero(l.valor), numerica: true },
];

function desenhar(parametros: Record<string, string>, linhas: Linha[], total: number) {
  return renderToStaticMarkup(
    <TabelaPaginada
      legenda="Protocolos"
      colunas={colunas}
      linhas={linhas}
      chaveDaLinha={(l) => l.protocolo}
      total={total}
      paginacao={lerPaginacao(parametros)}
      caminho="/acompanhamento"
      parametros={parametros}
    />,
  );
}

describe("TabelaPaginada", () => {
  it("desenha só as linhas recebidas e a faixa do total", () => {
    const html = desenhar({ regiao: "R03", pagina: "2" }, [{ protocolo: "P-1", valor: 1234 }], 120);
    expect(html).toContain("<caption");
    expect(html).toContain("P-1");
    expect(html).toContain("1.234");
    expect(html).toContain("51–100 de 120");
    expect(html).toContain("Página 2 de 3");
    // Os links de página mantêm o filtro.
    expect(html).toContain('href="/acompanhamento?regiao=R03"');
    expect(html).toContain('href="/acompanhamento?regiao=R03&amp;pagina=3"');
  });

  it("na única página, os botões de voltar e avançar ficam desabilitados", () => {
    const html = desenhar({}, [{ protocolo: "P-1", valor: 1 }], 1);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Página anterior"/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Próxima página"/);
  });

  it("sem linhas, mostra a mensagem de vazio", () => {
    const html = desenhar({}, [], 0);
    expect(html).toContain("Nenhuma linha com esses filtros.");
    expect(html).toContain("0 linhas");
  });
});
