# CLAUDE.md · pending-reconciliation

Instruções para o Claude Code neste repositório. O fluxo geral (branch, commits, PR) está em `CONTRIBUTING.md`.

## O projeto

Motor de conciliação diária da Orvalia Distribuição (empresa fictícia), com Postgres e aplicação Next.js.
Antes de mexer em regra, leia `docs/negocio-orvalia.md` (RN-01…RN-13) e `docs/modelo-de-dados.md`.

## Regras do repositório

- **Repositório público.** Só dados sintéticos e vocabulário da Orvalia. Antes de cada push, rode
  `npm run check:termos:historico` (lista local `.sensitive-terms.txt`, fora do Git). A saída nunca mostra o termo;
  não imprima nem copie o conteúdo da lista.
- `.private/` é material de bastidor e fica fora do Git: nunca copie conteúdo de lá para arquivos versionados.
- Confira a branch antes de alterar arquivos. Se não for a certa, avise e passe os comandos: quem troca de branch,
  sincroniza a `main` e faz `git add`/`commit`/`push` é o dono do repositório. O Claude prepara as mudanças, roda os
  checks e entrega os commits agrupados por assunto, com a mensagem pronta.
- Sem assinatura de ferramenta em commits, PRs ou documentos. O check do PR recusa a assinatura no corpo, que vira o
  commit da `main` no squash, e o `check:termos:historico`, nas mensagens dos commits da branch (`scripts/assinatura.ts`).
- O título do PR vira o commit da `main`: Conventional Commits, com tipo e escopo de `scripts/pr.ts`. O corpo segue o
  template, com as seções preenchidas e `Closes #N`. O check "Título e corpo do PR" confere os dois.
- Teste de regra de negócio cita o ID no nome: `it("RN-07: devolve só com DEVOLVIDO nos dois estágios")`.
- `fase` é coluna gerada no banco (RN-04) e nunca é escrita. O motor usa `derivarFase`, com a mesma regra; o teste
  `packages/engine/src/fase.test.ts` compara as duas. Mudou uma, mude a outra.
- Escrita da aplicação só nos campos das equipes, com autorização no servidor (RN-09). O estágio vem do catálogo do
  domínio (`ESTAGIOS_DAS_EQUIPES`, `estagiosQueAEquipeRegistra` em `@orvalia/db`, RN-12): mudou o catálogo, mude
  junto o `CHECK` (migration nova, gerada do schema) e, se mexer nos estágios do motor, a lista do gatilho
  `crp.conferir_estagio_da_equipe` (o `papeis.test.ts` confere as duas).
- Toda edição como `orv_web` diz quem fez, na transação (`set_config('orv.usuario', …, true)`): o gatilho
  `crp.registrar_alteracao_da_equipe` grava cada campo em `audit.alteracoes` e recusa a edição sem autor (ADR-0011).
  Na aplicação, o autor vem de `autorDaEdicao` ("persona X, IP com hash Y"); no gerador, de `USUARIO_DAS_EQUIPES`.
- Toda planilha ou CSV que a aplicação entrega sai de `paraXlsx`/`paraCsv` (`apps/web/src/lib/exportacao.ts`), que
  neutraliza fórmula (ADR-0004, item 3); download novo passa pelo limite de taxa `download` antes de consultar.
- A simulação pela aplicação (`simularPelaTela`, `apps/web/src/servidor/simulacao.ts`) roda como `orv_simulacao`
  (ADR-0013), que não escreve na CRP: o login da aplicação o alcança só por `SET LOCAL ROLE`. Uma por vez
  (`pg_try_advisory_xact_lock`, chave própria) e com cache em `demo.simulacoes`, consultado antes da cota. Tabela nova
  que o motor escreve na simulação concede também ao `orv_simulacao`; estado novo que mude o resultado da simulação
  entra na assinatura do cache (`assinaturaDaSimulacao`).
- Ação de operador confere a conta na própria ação, com `autorizarOperador` (ID numérico contra
  `OPERATOR_GITHUB_ID`, ADR-0014), antes de abrir transação ou chamar o GitHub. Gravar, avançar e restaurar disparam os
  workflows (`despacho.ts`): a aplicação não recebe `orv_engine` nem `orv_synth`. Defeito programado roda como
  `orv_operador`, só para dia depois do atual. Cookie selado novo ganha finalidade própria (`Finalidade` em `selo.ts`).
- O cadastro (equipe, carteira, parceiros de fora) é da gestão da CRP, no papel `orv_cadastro` (RN-13, ADR-0012),
  que o login da aplicação só alcança por `SET LOCAL ROLE` com `orv.usuario` na transação. Nunca dê colunas do
  cadastro ao `orv_web`. Tabela nova do cadastro concede ao `orv_cadastro`, ganha o gatilho
  `crp.registrar_alteracao_do_cadastro` e entra no enum `audit.tabela_do_cadastro` (`TABELAS_DO_CADASTRO`).
- O schema `analytics` (views e views materializadas do painel) fica fora do `schemaFilter` do Drizzle: muda por
  migration SQL escrita à mão (`npx drizzle-kit generate --custom --name …` em `packages/db`). View materializada
  nova entra em `VIEWS_DO_PAINEL` (`packages/engine/src/execucao.ts`), com índice único (o refresh é `CONCURRENTLY`)
  e `GRANT MAINTAIN` para o `orv_engine` na mesma migration.
- A limpeza da janela de 7 dias (`limparJanela`) apaga linhas de `raw`, `staging` e `audit.funil_linhas`, e depois de
  cada gravação o motor roda `VACUUM` nelas (`devolverEspacoDaJanela`, #96), conferindo antes o `MAINTAIN`: sem ele, o
  Postgres pularia a tabela sem erro. Tabela nova que a limpeza esvazia entra em `TABELAS_DA_JANELA` e ganha
  `GRANT MAINTAIN` para o `orv_engine` na mesma migration (o `papeis.test.ts` confere `raw` e `staging` inteiros).
- Gravação de dia na CRP pega a trava `travarGravacao` (`packages/engine/src/execucao.ts`) antes de ler o último dia
  gravado (ADR-0008), na transação de fora. Cada tentativa roda num savepoint e um `ConflitoDeVersao` repete a
  tentativa, até `MAXIMO_DE_TENTATIVAS` (ADR-0009). O PGlite tem uma conexão só e não reproduz a corrida: o
  `trava.test.ts` confere a ordem, e o `tentativas.test.ts` simula a edição concorrente pelo gancho `aoLerCrp`.
- ADR novo (`docs/adr/NNNN-titulo.md`) entra também na tabela de ADRs do README e na lista de `apps/web/src/lib/sobre.ts`
  (tela Sobre): o `sobre.test.ts` falha se faltar.
- Mudança de esquema = migration Drizzle nova. Nunca edite uma migration já aplicada na `main`.
- Tabela ou schema novo concede as permissões dos papéis (`orv_*`) na mesma migration; o `papeis.test.ts` falha se
  faltar. Nada de `ALTER DEFAULT PRIVILEGES`.
- Na Neon, quem migra é o dono do banco, sem superusuário (#159). Papel novo concede, na mesma migration e só quando
  quem migra não é superusuário, `GRANT <papel> TO current_user WITH INHERIT FALSE, SET TRUE` (como a `0028`), e
  entra na lista do `dono-sem-superusuario.test.ts`. Gatilho ou função que reconhece um papel usa
  `pg_has_role(…, 'USAGE')`, nunca `'MEMBER'`: o dono é membro de todos com `ADMIN`. O job `postgres` do CI migra e
  testa como `orv_dono_de_teste`, sem superusuário.
- `packages/synth` é reprodutível por semente: todo sorteio passa por `criarAleatorio` (o ESLint proíbe
  `Math.random` e `Date.now` lá), cada parte sorteia na própria sequência (`derivar("rotulo")`) e o
  `mundo.test.ts` guarda o hash do mundo da semente 42. Mudou o mundo de propósito, atualize o hash no mesmo commit.
- O synth **não importa** o `@orvalia/engine`: o gabarito tem que ser independente do código que avalia.
- Testes e seed rodam no PGlite. Nunca use a `DATABASE_URL` de produção fora do ambiente de produção.
- Erro que vai para `audit.execucoes.mensagem` ou para o log passa por `mensagemDoErro` (`packages/engine/src/erros.ts`):
  ela traz a causa do Postgres e nunca os parâmetros, que na carga em massa são o extrato inteiro (#101).
- Todo script que mexe em banco abre a conexão por `abrirBanco()` (`@orvalia/db/client`), nunca pelo driver direto:
  é ali que `decidirConexao` recusa produção fora de produção (ADR-0002). A aplicação web abre por
  `bancoDaAplicacao()` (`apps/web/src/servidor/banco.ts`), sempre pelo driver `pg` (`@orvalia/db/postgres`).
- A CSP (ADR-0004, item 6) vem do `apps/web/src/proxy.ts`, com nonce por requisição, e não tem `'unsafe-eval'` em
  produção: script que a aplicação injeta recebe o nonce de `x-nonce`. Na web, o Zod vem de `@/lib/zod`, que liga o
  `jitless` (o ESLint recusa o import direto de `zod` em `apps/web`).
- Código que recebe o banco usa o tipo `BancoDaCrp` (e `TransacaoDaCrp`) do `@orvalia/db`, que serve ao PGlite e ao
  `pg`, nunca o tipo de um driver. Do `execute` cru, leia só `rows`.

## Comandos

- `npm run check`: tudo o que o CI roda (format, lint, typecheck, testes). Rode antes de cada push.
- `npm run check:termos` (arquivos atuais) e `npm run check:termos:historico` (mais histórico e mensagens): saem com
  2 se a lista não existir ou estiver vazia. O CI roda a mesma busca no job "Termos sensíveis", com a lista do segredo
  `SENSITIVE_TERMS` (`TERMOS_SENSIVEIS` aponta o arquivo) e o título e o corpo do PR (#173). Ele não substitui a
  busca local, que vem antes do push. A saída nunca mostra o termo nem caminho que tenha um (`caminhoSeguro`).
- `npm test` / `npm run test:watch`, `npm run lint`, `npm run typecheck`, `npm run format`.
- Pacotes TypeScript são consumidos direto do código-fonte (`exports` apontando para `src/*.ts`), sem build.
  Imports relativos usam a extensão `.ts`.
- TypeScript fixado em 6.0 enquanto o typescript-eslint não suportar o 7.
- O major do `@types/node` é o mesmo do Node do projeto (`.nvmrc`, `engines`). Os dois sobem juntos, num PR
  próprio; por isso o Dependabot não sugere o major do `@types/node`. Um PR de major dele não se mescla.
- `npm run db:generate`: gera a migration depois de mudar `packages/db/src/schema`. O CI falha se o esquema e as
  migrations divergirem.
- `npm run db:migrate`: aplica as migrations no banco local (`.pglite/`, ou `PGLITE_DIR`).
- Testes com banco usam `criarBancoDeTeste()` (PGlite em memória, já migrado) e `TIMEOUT_BANCO_MS` em hooks/testes
  que abrem banco.
- A suíte roda no máximo um processo a cada 3 GB de memória (`vitest.config.ts`), porque um processo de teste passa de
  1,5 GB. Os tempos limite (60 s por teste, 120 s por gancho) só pegam teste travado: não ponha tempo curto para medir
  desempenho, use `npm run medir:execucao`. Para forçar outro número de processos, `npx vitest run --maxWorkers N`.
- Teste que precisa da semente 42 a partir de 05/01/2026 usa `simulacaoDeReferencia(dias)` (`@orvalia/synth/testing`):
  o `globalSetup` gera o mundo, o legado e os 10 primeiros dias uma vez por rodada, em segundo plano, numa pasta
  temporária, e cada arquivo espera a pasta e lê só o que precisa. No modo watch, cada teste calcula na hora. O teste do gerador em si continua simulando.
- `npm run e2e [-- --trace off]`: compila a aplicação e roda o Playwright (`apps/web/e2e/*.e2e.ts`) sobre o PGlite
  de `scripts/e2e-banco.ts` (11 dias da semente 42, semeado uma vez em `.e2e/` e copiado a cada rodada). O teste falha
  com violação de CSP, erro no console, resposta 4xx/5xx ou violação WCAG AA do axe: tela nova do roteiro entra na
  lista do `acessibilidade.e2e.ts`. Com outro Chromium instalado, `ORV_E2E_CHROMIUM` aponta para o executável. O
  login do operador vai a um dublê do GitHub (`apps/web/e2e/github-duble.ts`), por `ORV_GITHUB_DUBLE`, que a
  aplicação só aceita com `ORV_AMBIENTE=local` e endereço `http` de loopback: fora disso, o login do operador fica
  desligado. Nunca configure essa variável fora da máquina.
- `npm run gif:roteiro`: compila e grava o roteiro de 3 minutos (`apps/web/e2e/gif/roteiro.gif.ts`, config
  `playwright.gif.config.ts`, fora do CI) sobre o banco do E2E, pelos quadros do CDP, e converte com o `ffmpeg` do PATH
  em `docs/img/roteiro.gif` (`scripts/gif-do-roteiro.ts`). Mudou uma tela do roteiro, refaça o GIF.
- `npm run dev`: aplicação web (`apps/web`, Next.js) em `localhost:3000`. `npm run build` compila como no CI.
- `@orvalia/db` exporta só domínio, esquema e `decidirConexao` (código puro). O cliente PGlite fica em
  `@orvalia/db/client`: a aplicação web não deve importá-lo, senão o build tenta empacotar caminhos de disco e o WASM.
  O driver `pg` fica em `@orvalia/db/postgres`, que a aplicação importa.
- `npm run db:servir [-- --porta 5433]`: serve o `.pglite/` pelo protocolo do Postgres em 127.0.0.1, para a aplicação
  (`DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres`, `ORV_AMBIENTE=local`). Enquanto roda, abrir a pasta
  direto é recusado: os scripts usam as mesmas duas variáveis.
- Testes do caminho do `pg` usam `criarPostgresDeTeste()` (`@orvalia/db/testing`): um PGlite em memória servido numa
  porta livre, ou, com `ORV_TESTE_POSTGRES_URL`, um banco novo no Postgres do job `postgres` do CI. Os arquivos se
  chamam `postgres.test.ts` (ou `banco.test.ts`, na web), que é o filtro do job.
- Para adicionar dependência, se o `npm install` falhar com `edgesOut` (#53): escreva a versão exata no
  `package.json`, rode `npm install --package-lock-only` e depois `npm ci`.
- `npm run synth -- --advance`: avança o ERP gravado um dia útil, retomado de `erp.*` (semente, início e dia vêm de
  `erp.calendario`); no dia de extrato velho, lê o extrato anterior de `erp.extrato_entregue` (ADR-0015), a caixa de
  saída do ERP com o último extrato, e `npm run synth -- --exportar` escreve dali o arquivo para o motor. Tem que sair igual à
  simulação contínua, e o `avanco.test.ts` confere: estado novo que a simulação guarde entre um dia e outro precisa
  voltar do banco em `retomarErp`/`avancarSynth`.
- `npm run synth -- --start 2026-01-05 --days 60 --seed 42`: gera o mundo e simula o ERP. Extratos e gabaritos vão para
  `data/raw/synth/` (fora do Git, ~10 MB por dia) e o estado do ERP para o schema `erp`. Nos testes, use poucos dias.
- `npm run implantar`: implantação da CRP (cadastro, parceiros de fora conhecidos e carga inicial em `crp`), reconstruída pela semente e pelo início
  gravados em `erp.calendario`. Roda como `orv_engine` e só num `crp` vazio; para refazer, apague o banco local.
- `npm run equipes -- --date AAAA-MM-DD`: as equipes simuladas editam o acompanhamento no dia, como `orv_web` (só os
  campos delas), e o gabarito da RN-07 da gravação seguinte vai para `data/raw/synth/equipes/`. Rode depois da
  gravação do dia.
- `npm run seed -- --start 2026-01-05 --days 60 --seed 42`: num banco vazio, implanta a CRP e grava os dias com as
  equipes simuladas entre um e outro, tudo em memória (sem `data/raw/synth/`). Termina com `VACUUM FULL` e imprime o
  tamanho de cada schema e das maiores tabelas. Sai com 2 se o banco já tiver CRP ou ERP. Mexeu no que a execução
  grava, rode o seed de novo e atualize o orçamento no `modelo-de-dados.md`.
- O workflow manual "Seed do demo na Neon" (`.github/workflows/seed-neon.yml`, #159) migra e roda o seed no branch
  `seed` da Neon como `ORV_AMBIENTE=preview`, com a URL só do segredo `NEON_SEED_URL` (conexão direta do dono) e o
  host da produção em `NEON_HOST_PRODUCAO`, os dois mascarados no log. Nunca aponte esse workflow para a produção.
- O "Agendamento diário" (`.github/workflows/agendamento.yml`, #139) avança o ERP e grava o dia na produção, no
  environment `production`, com o login `orv_agendamento` (orv_engine herdando, orv_synth só por SET). As entradas do
  `workflow_dispatch` são o contrato com `WORKFLOWS` (`apps/web/src/servidor/despacho.ts`): o `operador.test.ts`
  confere que o workflow aceita o que a tela manda. Códigos 2 e 4 do motor são aviso, não falha; o 3 roda `npm run
painel`. Runbook no CONTRIBUTING.
- A "Restauração do demo" (`.github/workflows/restauracao.yml`, #140) volta o `main` da Neon ao `seed` pela API
  (`scripts/neon.ts`, ADR-0016): o `seed` é o pai, o `main` não tem filhos (previews nascem do `seed`) e login novo do
  ar nasce no `seed`. O pedido não é idempotente: só o 423 é repetido.
- Workflow com segredo da Neon instala com `npm ci --ignore-scripts`, recebe o segredo só depois disso e roda num
  environment, só na `main` (ou em PR do próprio repositório, no preview): o `scripts/workflows.test.ts` confere. Fora
  da máquina, a `DATABASE_URL` tem `sslmode=require` (`decidirConexao` recusa sem TLS). Auditoria em
  `docs/auditoria-de-seguranca.md` (#142).
- No ar, a Vercel só conhece o `orv_app`, e ninguém migra à mão (ADR-0017): `migrations.yml` migra o `seed` e depois o
  `main` no push na `main`, e `migrations-preview.yml` migra o `preview/<branch>` do PR, com a URL do dono pedida à API
  da Neon (`scripts/url-do-dono.ts`). Toda migration funciona com o código anterior: expandir num PR, contrair noutro.
- `normalizarNome` fica no `@orvalia/db`: define o `nome_normalizado` de `crp.parceiros_carteira` e
  `crp.parceiros_fora`, então a implantação e o motor usam a mesma função.
- `npm run engine -- --date AAAA-MM-DD [--mode simulacao|gravacao] [--in pasta]`: roda o motor sobre
  `EXR_AAAAMMDD.csv` (padrão `data/raw/synth/extratos/`). Simula por padrão; `gravacao` grava o dia na CRP, um dia por
  vez e em ordem. Sai com 0 (simulada ou gravada), 2 (recusada pelas travas), 3 (gravada, mas o refresh do painel falhou: RN-10),
  4 (recusada porque o volume saiu do normal: `--confirmar-anomalia "quem e por quê"` grava mesmo assim e registra em
  `audit.execucoes.anomalia_confirmada_por`, #109) ou 1 (erro). O código vem de `ResultadoDaExecucao.codigoSaida`. A execução fica em `@orvalia/engine/execucao` (lê arquivo e grava no banco); o índice
  do motor continua puro, porque a aplicação web o importa.
- `npm run painel`: refaz o refresh do painel como `orv_engine` e fecha as gravações em aberto (RN-10, #104). Sai com 0 ou 1.
  `atualizarPainel` marca `audit.execucoes.painel_atualizado_em` na mesma transação; gravação concluída com a coluna
  nula é painel atrasado, por falha do refresh ou por queda do processo depois do `COMMIT`.
- `npm run avaliar:matching -- --sementes 200`: avalia o aviso de parceiro parecido (RN-11) contra o gerador e imprime,
  em Markdown, o resumo das medidas e a curva de precisão × revocação (~6 min com 200 sementes). A medida e o limiar do
  motor ficam em `packages/engine/src/parecidos.ts`; mudou um dos dois, refaça a avaliação e atualize o ADR-0005.
- `npm run avaliar:anomalias -- --sementes 20 --dias 120`: mede a detecção de anomalias de volume contra os picos de
  novos do gerador e imprime a curva de precisão × revocação por limiar (~4 min). A regra e os parâmetros ficam em
  `packages/engine/src/anomalias.ts` (`PARAMETROS_ANOMALIA`); mudou um deles, refaça a avaliação e atualize o
  ADR-0007. A `analytics.mv_volume_execucoes` só abre o `audit.execucoes.anomalia` que o motor grava: a regra não
  se repete em SQL.
- `npm run avaliar:previsao -- --sementes 20 --dias 120`: mede o erro de cada modelo de previsão de backlog por
  horizonte, por backtest com origem móvel sobre as séries do gerador (~2 min). Modelos e parâmetros ficam em
  `packages/engine/src/previsao.ts` (`PARAMETROS_PREVISAO`); mudou um deles, refaça a avaliação e atualize o ADR-0010.
  A previsão vai para `audit.execucoes.backlog`, e as views `mv_backlog_diario` e `mv_previsao_backlog` só abrem o JSON.
- `npm run medir:execucao -- --repeticoes 7`: mede cada etapa da gravação do primeiro dia da semente 42, num PGlite
  novo por repetição, e imprime a mediana em Markdown. Mudou a carga (`inserirEmMassa`, ADR-0006), meça antes e
  depois na mesma máquina. O hash do banco no `gravacao.test.ts` prova que o resultado não mudou; se mudou de
  propósito (regra, gerador ou esquema), atualize o hash no mesmo commit.
- Mudou uma regra de negócio: suba `VERSAO_REGRAS` (`packages/engine/src/versao.ts`).
