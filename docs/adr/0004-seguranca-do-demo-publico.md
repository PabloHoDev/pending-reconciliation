# ADR-0004 · Segurança do demo público

- **Status:** aceito
- **Data:** 2026-12-09

## Contexto

A aplicação vai ao ar como um demo aberto (`telas.md`): qualquer pessoa entra sem login, escolhe uma persona de
analista e edita dados de verdade do banco de produção do demo, roda simulações do motor sobre ~40 mil linhas e
baixa planilhas. Só o operador tem login real.

Isso cria riscos que um sistema interno não teria:

- **custo e disponibilidade:** a simulação é a ação mais cara do sistema e está aberta para qualquer um;
- **vandalismo:** o que um visitante escreve aparece para o próximo, inclusive para quem avalia o portfólio;
- **dado de visitante em planilha:** observações digitadas por estranhos vão para o `.xlsx` exportado;
- **autorização:** a persona é escolhida pelo próprio visitante, então ela não pode decidir nada sozinha;
- **ações do operador:** gravar execução, avançar o calendário e restaurar o demo não podem vazar para as personas.

Os dados são sintéticos (sem LGPD no caminho), mas o demo é a vitrine do projeto: ele precisa continuar de pé e
apresentável.

## Decisão

### 1. Limite de taxa no próprio Postgres

- Os limites ficam numa tabela do banco (`demo.limites`, chave + janela de tempo + contagem, com `INSERT … ON
CONFLICT DO UPDATE` atômico), não em memória: numa função serverless cada requisição pode cair numa instância
  diferente, e um contador em memória não limita nada.
- A chave é um **HMAC do IP** com um segredo próprio (`RATE_LIMIT_SECRET`). O IP bruto não é gravado nem logado. O
  IP vem só do cabeçalho que a plataforma de hospedagem preenche, nunca de um cabeçalho que o cliente possa forjar.
- Limites iniciais, ajustáveis por variável de ambiente:

  | Ação                      | Por IP               | Global    |
  | ------------------------- | -------------------- | --------- |
  | Simulação                 | 5 a cada 10 minutos  | 1 por vez |
  | Edição de campo de equipe | 30 a cada 10 minutos | —         |
  | Download `.xlsx` / CSV    | 20 a cada 10 minutos | —         |

- **Uma simulação por vez**, com `pg_try_advisory_lock`: se outra está rodando, a resposta é "tente em instantes"
  em vez de fila. O resultado da simulação do dia fica em cache, com chave pelo dia de negócio, pelo defeito
  injetado e pela maior `versao` dos protocolos: sem edição nova, a mesma simulação não roda de novo.
  _Revisto no [ADR-0013](0013-simulacao-pela-aplicacao.md) (#129): a trava é a de transação
  (`pg_try_advisory_xact_lock`), que não fica presa à conexão do pool. A chave do cache troca a maior `versao` pelo
  maior id das trilhas de alteração, que muda com qualquer edição. A simulação roda no papel `orv_simulacao`._
- As linhas antigas de `demo.limites` são apagadas na execução diária.

### 2. Edição pelas personas: lista fechada onde der, texto curto onde não der

- `estagio_hub` e `estagio_central` aceitam **só valores de uma lista** por equipe (validação Zod no servidor e
  `CHECK` no banco). `analista_*` aceita só nomes da equipe ativa daquela região.
- `obs_hub` e `obs_central` são o único texto livre: até **280 caracteres**, sem caracteres de controle, guardados
  como texto puro e exibidos sempre como texto (nunca como HTML).
- **Sem filtro de palavrões.** Listas de palavras são fáceis de contornar e bloqueiam texto legítimo. A defesa
  contra vandalismo é o conjunto: limite de taxa, auditoria de cada alteração (quem é "persona X, IP com hash Y"),
  restauração semanal do demo e o botão **Restaurar agora** do operador.

### 3. Exportação sem fórmula de visitante

- Toda célula de texto do `.xlsx` e do CSV que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro ganha
  um apóstrofo na frente (prevenção de _CSV/formula injection_). No `.xlsx`, as células são gravadas com tipo texto.
- A regra vive numa função única, com teste, usada por todas as exportações. Ficou na aplicação
  (`apps/web/src/lib/exportacao.ts`, #128), que é de onde as planilhas saem: o `.xlsx` é montado ali mesmo, com
  toda célula de texto em `inlineStr` e nenhuma fórmula.

### 4. Sessão das personas e autorização

- A persona vive num **cookie selado** (criptografado e assinado) com `SESSION_SECRET`: `httpOnly`, `Secure`,
  `SameSite=Lax`, validade de 8 horas. Conteúdo: persona, região (só para o hub) e quando foi emitido.
- **A região vem do cookie, nunca do formulário.** Cada Server Action confere, no servidor:
  1. qual persona está na sessão;
  2. se o campo pedido está na lista de campos daquela persona (RN-09);
  3. se o protocolo é da região da sessão, quando a persona é hub;
  4. a `versao` do protocolo (controle otimista).
- O banco é a segunda camada: a aplicação conecta com o papel `orv_web`, que só tem `UPDATE` nas colunas das
  equipes (`modelo-de-dados.md`, seção 5).
- **Teste de IDOR obrigatório:** o hub da R03 tenta editar um protocolo da R05 (trocando o identificador na
  requisição) e recebe recusa do servidor, sem alteração no banco.
- As Server Actions do Next.js já recusam requisições de outra origem; o `SameSite=Lax` completa a proteção contra
  CSRF.

### 5. Operador por GitHub, conferido pelo ID numérico

- Login com GitHub OAuth (feito pela aplicação, com `state` e PKCE: [ADR-0014](0014-acoes-do-operador.md)). O operador é reconhecido pelo **ID numérico** da conta (`OPERATOR_GITHUB_ID`),
  não pelo login: o login pode ser trocado e depois registrado por outra pessoa.
- Qualquer outra conta do GitHub que faça login continua sendo visitante.
- Toda ação de operador confere o ID no servidor, na própria ação, e não só na tela.

### 6. Cabeçalhos HTTP

- `Content-Security-Policy` com _nonce_ por requisição: `default-src 'self'`, `script-src 'self' 'nonce-…'
'strict-dynamic'`, `img-src 'self' data:` mais o domínio dos avatares do GitHub, `frame-ancestors 'none'`,
  `base-uri 'self'`, `form-action 'self'` mais o GitHub (login), `object-src 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` sem
  câmera, microfone e geolocalização, e `poweredByHeader: false` no `next.config.ts`.
- O HSTS fica com a plataforma de hospedagem, que já serve só HTTPS.
- Estilo inline (gráficos e componentes) é a única exceção aceita (`style-src 'self' 'unsafe-inline'`).

### 7. Execução diária e segredos de produção

- O agendamento diário roda num **environment `production`** do GitHub Actions, restrito à `main`, com os segredos
  só dele. O workflow declara `permissions: contents: read`, tem `timeout-minutes` e um grupo de `concurrency`
  para duas execuções nunca se sobreporem. O operador gravando à mão fica de fora desse grupo: quem garante a ordem
  dos dias entre os dois é a trava da gravação no banco (ADR-0008).
- Cada processo usa o papel do banco que precisa: o motor com `orv_engine`, a aplicação com `orv_web`, o gerador
  com `orv_synth`. Nenhum usa o dono do banco.
- A fábrica de conexão recusa a URL de produção fora de produção (ADR-0002, #32).
- O agendamento (`agendamento.yml`, #139) usa um login próprio, `orv_agendamento`: membro do `orv_engine` herdando,
  porque o `VACUUM` da janela roda com o papel do login (#96), e do `orv_synth` só por `SET ROLE`. Não é o dono do
  banco nem o login da aplicação.

## Alternativas consideradas

| Opção                                  | Por que não                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Limite de taxa em memória              | Não funciona em serverless: cada instância tem o próprio contador                                                                       |
| Redis gerenciado para o limite de taxa | Funciona bem, mas é mais um serviço, mais um segredo e mais um plano gratuito para acompanhar. O Postgres já está lá e o volume é baixo |
| Exigir login para editar               | Tira o atrito que faz o demo funcionar em 3 minutos. O dado é sintético e o demo é restaurado; o risco não paga o atrito                |
| Filtro de palavrões nas observações    | Fácil de contornar e com falso positivo. Limite de tamanho, auditoria e restauração resolvem melhor                                     |
| Persona em JWT legível pelo navegador  | Expõe o conteúdo e convida a adulteração; o cookie selado não é legível nem editável                                                    |
| Fila de simulações                     | Mais infraestrutura para um caso raro. "Uma por vez" com cache cobre o uso real do demo                                                 |

## Consequências

- Nasce o schema `demo` (limites e cache de simulação), fora do domínio da CRP, com limpeza diária.
- Cada simulação carrega o extrato inteiro em `raw`, `staging` e `audit.funil_linhas` (~35 MB vivos no dia da
  semente 42). A limpeza guarda, por dia, só o detalhe da última simulação e o da gravação (#99): o armazenamento
  não cresce com o número de visitantes, e com o autovacuum da Neon o banco estabiliza em ~2 cópias do extrato por
  dia simulado (`modelo-de-dados.md`, orçamento de armazenamento).
- `.env.example` ganha `RATE_LIMIT_SECRET` e troca `OPERATOR_GITHUB_LOGIN` por `OPERATOR_GITHUB_ID`.
- A Etapa 6 (#9) implementa os itens 2 a 6, com os testes citados. A Etapa 7 (#10) implementa o item 7 e confere os
  cabeçalhos no ar. Os papéis do banco entram pela #31, e a trava de conexão pela #32.
- O tempo da simulação dentro de uma função serverless precisava ser medido. Na Etapa 4 só deu para medir no local:
  de 12 a 24 s sobre ~41 mil linhas no PGlite, quase tudo carga do `raw` e do `staging`. Com a carga em massa
  (#61, ADR-0006), a gravação de um dia caiu para ~6 s no PGlite local. **Medido no ar em 29/12/2026 (#141)**, na
  Vercel em São Paulo (`gru1`) contra a Neon em `sa-east-1`, pela tela Simular:

  | Caso                                       |    Tempo | Etapas que pesam                                        |
  | ------------------------------------------ | -------: | ------------------------------------------------------- |
  | Extrato inteiro (44.819 linhas), sem cache |    7,7 s | `raw` 2,2 s, `staging` 1,3 s, registro do funil 1,0 s   |
  | A mesma simulação de novo (cache)          | imediato | nenhuma: devolve a execução guardada, sem rodar o motor |
  | Extrato filtrado, recusado pela trava      |   786 ms | leitura e limpeza; para antes do funil                  |

  O plano Hobby, com o Fluid compute (padrão dos projetos novos), dá até 300 s por função. A simulação cabe com
  folga, e o plano B (ler o resultado pré-calculado pelo agendamento) não é preciso. As páginas que disparam a
  simulação (`/execucoes/simular` e `/acompanhamento`) fixam `maxDuration = 60`: uma simulação travada falha em um
  minuto, em vez de segurar a trava da simulação, que deixa rodar uma por vez, por cinco.

- Um visitante determinado ainda consegue escrever algo ruim numa observação antes de bater no limite. O risco é
  aceito: o texto é curto, auditado e some na restauração.
