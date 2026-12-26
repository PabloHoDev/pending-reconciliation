/**
 * O conteúdo das telas Início e Sobre (#134): textos fixos, que não dependem do banco. Os ADRs e as camadas do banco
 * seguem `docs/adr/` e `docs/modelo-de-dados.md`; o `sobre.test.ts` confere os dois contra os arquivos.
 */

export const REPOSITORIO = "https://github.com/PabloHoDev/pending-reconciliation";

/** Link para um arquivo ou pasta do repositório, na `main`. */
export const noRepositorio = (caminho: string): string =>
  `${REPOSITORIO}/${caminho.includes(".") ? "blob" : "tree"}/main/${caminho}`;

export interface Adr {
  numero: string;
  titulo: string;
  arquivo: string;
  /** O que a decisão resolve, em uma frase. */
  resumo: string;
}

export const ADRS: readonly Adr[] = [
  {
    numero: "0001",
    titulo: "Stack: TypeScript, Next.js e monorepo",
    arquivo: "0001-stack-nextjs-typescript-monorepo.md",
    resumo:
      "Uma linguagem só, do gerador ao painel, em workspaces que o motor e a aplicação dividem.",
  },
  {
    numero: "0002",
    titulo: "Banco: Postgres embutido no local (PGlite) e Neon no ar",
    arquivo: "0002-postgres-pglite-local-neon-no-ar.md",
    resumo: "O mesmo Postgres em todo lugar; produção é recusada fora de produção.",
  },
  {
    numero: "0003",
    titulo: "Um destino por protocolo, garantido pelo modelo",
    arquivo: "0003-destino-unico-por-protocolo.md",
    resumo:
      "Acompanhamento, arquivo e devoluções são views de uma tabela só: um protocolo não fica em dois lugares.",
  },
  {
    numero: "0004",
    titulo: "Segurança do demo público",
    arquivo: "0004-seguranca-do-demo-publico.md",
    resumo:
      "Limite de taxa por IP no Postgres, sessão selada, autorização no servidor, CSV sem fórmula e CSP com nonce.",
  },
  {
    numero: "0005",
    titulo: "Aviso de parceiro parecido por Damerau-Levenshtein normalizada, limiar 0,94",
    arquivo: "0005-matching-de-parceiro-parecido.md",
    resumo: "O limiar saiu da curva de precisão × revocação medida contra o gerador.",
  },
  {
    numero: "0006",
    titulo: "Carga em massa do extrato por um parâmetro JSON, sem COPY",
    arquivo: "0006-carga-em-massa-por-json.md",
    resumo: "Dezenas de milhares de linhas num insert só, igual no PGlite e no Postgres.",
  },
  {
    numero: "0007",
    titulo: "Anomalias de volume por z-score robusto, calculadas pelo motor",
    arquivo: "0007-anomalias-de-volume.md",
    resumo: "Mediana e MAD das últimas 20 gravações; o painel só mostra o que o motor gravou.",
  },
  {
    numero: "0008",
    titulo: "Uma gravação por vez, por trava consultiva na transação",
    arquivo: "0008-uma-gravacao-por-vez.md",
    resumo: "A segunda gravação do mesmo dia espera e cai na trava de dia já gravado.",
  },
  {
    numero: "0009",
    titulo: "Gravação tolerante às edições das equipes",
    arquivo: "0009-gravacao-tolerante-a-edicoes.md",
    resumo: "Conflito de versão desfaz só a tentativa, num savepoint, e a próxima relê a CRP.",
  },
  {
    numero: "0010",
    titulo: "Previsão de backlog: o ingênuo, com o erro medido",
    arquivo: "0010-previsao-de-backlog.md",
    resumo:
      "Ganhou o modelo mais simples no backtest; o erro de cada horizonte vai junto da previsão.",
  },
  {
    numero: "0011",
    titulo: "Observação num campo só, com as tratativas na trilha de auditoria",
    arquivo: "0011-observacao-e-trilha-das-tratativas.md",
    resumo:
      "Cada edição das equipes vira uma linha de auditoria, gravada por gatilho, com o autor.",
  },
  {
    numero: "0012",
    titulo: "Papel próprio para a gestão do cadastro, alcançado só por SET ROLE",
    arquivo: "0012-papel-da-gestao-do-cadastro.md",
    resumo: "O login da aplicação não herda o cadastro: entra nele só na transação da gestão.",
  },
  {
    numero: "0013",
    titulo: "Simulação pela aplicação num papel próprio, com cache e uma por vez",
    arquivo: "0013-simulacao-pela-aplicacao.md",
    resumo: "O visitante roda o motor sem gravar na CRP; a mesma simulação sai do cache.",
  },
  {
    numero: "0014",
    titulo: "Ações do operador: login próprio com GitHub, execução pelos workflows",
    arquivo: "0014-acoes-do-operador.md",
    resumo:
      "O operador é conferido pelo ID em cada ação; gravar, avançar e restaurar rodam nos workflows, não na aplicação.",
  },
  {
    numero: "0015",
    titulo: "O último extrato entregue fica no banco, na caixa de saída do ERP",
    arquivo: "0015-extrato-entregue-no-banco.md",
    resumo:
      "O extrato do dia fica no banco, e não no disco: o avanço e a gravação rodam em rodadas separadas no ar.",
  },
  {
    numero: "0016",
    titulo: "Branches da Neon: o seed é o pai, e a restauração volta o main ao pai",
    arquivo: "0016-branches-da-neon-e-restauracao.md",
    resumo:
      "O demo volta ao seed pela API da Neon, sem branch de backup: o main não tem filhos, e os logins nascem no seed.",
  },
  {
    numero: "0017",
    titulo: "Deploy na Vercel com o login da aplicação, e migrations pelo GitHub Actions",
    arquivo: "0017-deploy-na-vercel-e-migrations-no-ar.md",
    resumo:
      "A Vercel só conhece o orv_app; as migrations rodam no Actions como o dono, no seed e depois no main, com a URL pedida à API.",
  },
];

export interface Camada {
  schema: string;
  papel: string;
}

/** As camadas do banco, no caminho do dado (`docs/modelo-de-dados.md`). */
export const CAMADAS: readonly Camada[] = [
  {
    schema: "erp",
    papel: "A origem simulada: estado dos repasses e calendário fictício. Só o gerador escreve.",
  },
  {
    schema: "raw",
    papel: "O extrato do dia como veio, tudo texto, com o hash do arquivo. Fica 7 dias.",
  },
  {
    schema: "staging",
    papel: "O extrato tipado e normalizado, com os problemas de qualidade por linha.",
  },
  { schema: "crp", papel: "O domínio: cadastro, protocolos (um destino cada) e histórico SCD2." },
  {
    schema: "audit",
    papel: "Execuções, funil, avisos, quebras e cada alteração, do motor ou das equipes.",
  },
  {
    schema: "analytics",
    papel: "Views materializadas do painel, atualizadas depois de cada gravação.",
  },
  { schema: "demo", papel: "Só do demo público: limite de taxa por IP e cache das simulações." },
];

export interface LinkDoCodigo {
  titulo: string;
  caminho: string;
  descricao: string;
}

export const LINKS_DO_CODIGO: readonly LinkDoCodigo[] = [
  {
    titulo: "Regras de negócio",
    caminho: "docs/negocio-orvalia.md",
    descricao: "RN-01 a RN-13, a fonte do motor e dos testes.",
  },
  {
    titulo: "Modelo de dados",
    caminho: "docs/modelo-de-dados.md",
    descricao: "Schemas, tabelas, papéis e o orçamento de espaço.",
  },
  { titulo: "Telas", caminho: "docs/telas.md", descricao: "Personas, mapa das telas e o roteiro." },
  {
    titulo: "Roteiro do projeto",
    caminho: "docs/roadmap.md",
    descricao: "As etapas e o que vem depois.",
  },
  {
    titulo: "Motor",
    caminho: "packages/engine",
    descricao: "A conciliação do dia: travas, matching, destinos e anomalias.",
  },
  {
    titulo: "Gerador",
    caminho: "packages/synth",
    descricao: "O mundo da Orvalia e o ERP, reprodutíveis por semente, com o gabarito.",
  },
  { titulo: "Banco", caminho: "packages/db", descricao: "Esquema Drizzle, migrations e papéis." },
  { titulo: "Aplicação", caminho: "apps/web", descricao: "Estas telas, em Next.js." },
];

export interface PassoDoRoteiro {
  titulo: string;
  texto: string;
  href: string;
  acao: string;
}

/** O roteiro de 3 minutos (`docs/telas.md`, seção 4). */
export const ROTEIRO: readonly PassoDoRoteiro[] = [
  {
    titulo: "Veja o dia no painel",
    texto: "O funil do último dia e o gráfico de controle do volume. Clique numa anomalia.",
    href: "/painel",
    acao: "Abrir o painel",
  },
  {
    titulo: "Injete um defeito",
    texto:
      "Simule com o defeito “extrato filtrado”: a trava recusa a gravação e explica o motivo, sem gravar nada.",
    href: "/execucoes/simular",
    acao: "Simular",
  },
  {
    titulo: "Marque DEVOLVIDO pelas duas equipes",
    texto:
      "Entre como analista do hub R03, abra um protocolo e marque DEVOLVIDO. Depois entre como Central e marque também.",
    href: "/entrar",
    acao: "Escolher a persona",
  },
  {
    titulo: "Simule agora",
    texto:
      "No acompanhamento, “Simular agora” mostra o protocolo em “Para devolução”, sem esperar o dia seguinte.",
    href: "/acompanhamento",
    acao: "Ir ao acompanhamento",
  },
  {
    titulo: "Confira a trilha",
    texto: "No protocolo, a linha do tempo das fases e a auditoria com as suas duas alterações.",
    href: "/auditoria",
    acao: "Abrir a auditoria",
  },
];
