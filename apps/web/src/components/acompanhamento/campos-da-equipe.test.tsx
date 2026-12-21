import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CamposDaEquipe } from "./campos-da-equipe.tsx";
import { EdicaoDaEquipe } from "./edicao-da-equipe.tsx";

/** Observação de visitante que tenta virar HTML (ADR-0004, item 2). */
const OBS = `<img src=x onerror="alert(1)"><b>ok</b>`;

const valores = { analista: "Hub Três", estagio: "EM ANÁLISE", obs: OBS };

describe("a observação é exibida como texto (ADR-0004, item 2)", () => {
  it("na leitura, o HTML da observação sai escapado, sem virar elemento", () => {
    const html = renderToStaticMarkup(<CamposDaEquipe valores={valores} />);
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;b&gt;ok&lt;/b&gt;");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
  });

  it("na edição, a observação vai como valor do campo de texto, também escapada", () => {
    const html = renderToStaticMarkup(
      <EdicaoDaEquipe
        protocolo="RP-R03"
        equipe="hub"
        valores={valores}
        versao={1}
        analistas={["Hub Três"]}
        estagios={["EM ANÁLISE", "DEVOLVIDO"]}
        acao={() => Promise.reject(new Error("não chamada ao desenhar"))}
      />,
    );
    expect(html).toContain(
      'value="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;b&gt;ok&lt;/b&gt;"',
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain('maxLength="280"');
  });

  it("o estágio da edição é só o catálogo da equipe, e o valor gravado aparece mesmo fora dele", () => {
    const html = renderToStaticMarkup(
      <EdicaoDaEquipe
        protocolo="RP-R03"
        equipe="hub"
        valores={{ analista: "Analista Antigo", estagio: null, obs: null }}
        versao={1}
        analistas={["Hub Três"]}
        estagios={["EM ANÁLISE", "DEVOLVIDO"]}
        acao={() => Promise.reject(new Error("não chamada ao desenhar"))}
      />,
    );
    const opcoes = [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
    expect(opcoes).toEqual(["", "EM ANÁLISE", "DEVOLVIDO", "", "Analista Antigo", "Hub Três"]);
  });
});
