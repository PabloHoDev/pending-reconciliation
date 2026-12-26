# ADR-0002 · Banco: Postgres embutido no local (PGlite) e Neon no ar

- **Status:** aceito
- **Data:** 2026-11-16, atualizado em 2026-12-21 (#137: driver `pg` e o PGlite servido pelo protocolo do Postgres) e em 2026-12-26
  (#142: TLS obrigatório fora da máquina)

## Contexto

O banco é o centro do projeto: substitui as planilhas compartilhadas e guarda a auditoria e a camada analítica
(ver `modelo-de-dados.md`). Os requisitos:

- SQL analítico de verdade: _window functions_, `percentile_cont`, views materializadas, schemas e permissões por
  coluna;
- rodar **sem instalar nada** na máquina de quem clona o repositório e nos testes do CI;
- ambientes separados (local, preview, produção), cada um com seu banco;
- custo zero.

## Decisão

**Postgres em todos os ambientes**, mudando só onde ele roda:

| Ambiente        | Banco                                           | Observação                                                                                                        |
| --------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Local           | **PGlite** em arquivo (`.pglite/`, fora do Git) | Postgres compilado para WebAssembly. Os scripts o abrem direto; a aplicação conecta nele pelo `npm run db:servir` |
| Testes / CI     | **PGlite em memória**                           | Cada suíte cria um banco novo, roda as migrations e descarta. Sem container                                       |
| Preview (PR)    | **Neon**, um branch de banco por PR             | Criado a partir do branch `seed` pela integração Neon-Vercel e apagado quando o PR fecha                          |
| Produção (demo) | **Neon**, branch `main`                         | Só recebe deploy a partir da `main`                                                                               |

- Esquema e migrations com **Drizzle**, com dois drivers e o mesmo esquema: PGlite (`@orvalia/db/client`) e
  **`pg`** (node-postgres, `@orvalia/db/postgres`) para o Postgres de verdade, o Neon inclusive. O motor, o gerador e a
  aplicação recebem o tipo `BancoDaCrp`, que serve aos dois: o resultado cru de `execute` traz as linhas em `rows`
  nos dois drivers (o `postgres.js` devolve um array, e por isso ficou de fora).
- **A aplicação sempre usa o `pg`**, também na máquina: `npm run db:servir` serve o `.pglite/` pelo protocolo do
  Postgres em `127.0.0.1` (`@electric-sql/pglite-socket`), e a aplicação conecta com `ORV_AMBIENTE=local`. Assim o
  build não empacota o WASM, e o caminho da máquina é o do ar. O servidor aceita várias conexões numa sessão só do
  PGlite: as consultas vão para uma fila, e enquanto uma conexão está numa transação as outras esperam. Enquanto ele
  roda, deixa o PID na pasta, e abrir a mesma pasta em outro processo é recusado (dois processos corrompem o banco).
- O branch Neon `seed` guarda o mundo Orvalia recém-gerado. A **restauração do ambiente de demonstração** é um
  reset do branch `main` a partir do `seed`, feito de forma agendada (ver `telas.md`, seção 3).
- O seed, os testes e os experimentos **nunca** apontam para o branch `main`. Todo script abre o banco por
  `abrirBanco()` (`@orvalia/db/client`), que decide pela função pura `decidirConexao` e recusa antes de conectar:
  - `DATABASE_URL` sem `ORV_AMBIENTE` (`local`, `preview` ou `producao`): o processo precisa dizer onde está;
  - `ORV_AMBIENTE=local` com um host que não é de loopback: `local` é só o banco da própria máquina, e por isso
    dispensa o `ORV_HOST_PRODUCAO`;
  - `ORV_AMBIENTE=producao` sem `NODE_ENV=production`;
  - `DATABASE_URL` sem `ORV_HOST_PRODUCAO`: sem o host de produção, nada garante que a URL não é a de produção;
  - uma URL cujo host é o de produção (`ORV_HOST_PRODUCAO`) rotulada como `preview`, ou `producao` com outro host.
    O host com o pooler da Neon (`ep-…-pooler.…`) conta como o mesmo do host direto (ADR-0017);
  - qualquer `DATABASE_URL` durante os testes (`NODE_ENV=test`): testes rodam só no PGlite;
  - `ORV_AMBIENTE=producao` sem `DATABASE_URL`: produção nunca cai no banco local.
  - em `preview` ou `producao`, uma URL sem `sslmode=require`, `verify-ca` ou `verify-full`: fora da máquina, a
    senha nunca vai pela rede sem TLS (#142).

  As mensagens de recusa nunca mostram a URL, que carrega a senha. O erro de conexão do driver também não: ele sai
  com o ambiente e o host, e a URL e a senha são tiradas da causa (`FalhaDeConexao`).

- **Migrations no Postgres de verdade não rodam ao abrir**, como no PGlite: roda o `npm run db:migrate`
  (`migrarBanco`), no deploy, com a conexão do dono do banco. Os papéis `orv_*` não criam objeto nenhum.

## Alternativas consideradas

| Opção                       | Por que não                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SQLite / Turso              | É embutido de verdade, mas o SQL analítico é mais pobre (sem schemas, sem permissão por coluna, sem views materializadas) e mostra menos para engenharia de dados                                      |
| Supabase                    | É Postgres e tem auth pronta, mas o projeto gratuito pausa por inatividade e não tem branch de banco por PR no plano gratuito                                                                          |
| DuckDB como banco principal | É excelente para análise, mas não é feito para escrita concorrente de uma aplicação web. Pode entrar depois para leitura de exportações Parquet                                                        |
| Postgres em Docker no local | Funciona, mas obriga a instalar Docker. Fica como opção documentada, sem ser obrigatório                                                                                                               |
| PGlite dentro do Next       | A aplicação abriria o `.pglite/` direto, com o PGlite fora do pacote. Seria mais simples, mas a máquina rodaria um caminho que o ar não roda, e o banco ficaria preso ao `next dev`, longe dos scripts |

## Consequências

- O mesmo SQL roda no teste e no ar. Um bug de dialeto aparece no CI, não em produção.
- O CI tem um job com um Postgres 17 de verdade (imagem fixada por digest), que roda as migrations, os papéis, o
  motor, o gerador e a aplicação pelo `pg`. O mesmo teste roda na máquina, pelo PGlite servido. Ele grava dois dias
  pelos dois drivers e confere que o banco fica igual no hash.
- O plano gratuito da Neon tem limite de armazenamento (na casa de 0,5 GB). Por isso **não se guarda todo extrato
  bruto para sempre**: a camada `raw` mantém só os últimos 7 dias de negócio, com no máximo a gravação e a última
  outra execução de cada dia (#99). O histórico vive nas tabelas do
  domínio, no histórico de fases e nas contagens por execução (`modelo-de-dados.md`, seção 6). Medido com o seed do
  demo (#91): 60 dias ocupam 250 MB compactados, ~92 % disso na janela de 7 dias. Sem `VACUUM`, apagar a janela não
  devolve espaço, e o banco chegou a 2,3 GB. O motor roda `VACUUM` nas tabelas da janela depois de cada gravação
  (#96): com a janela cheia, o banco para de crescer e fica em 343 MB (67 % do plano gratuito), e a janela de 7 dias
  cabe no orçamento.
- O PGlite roda num processo só, e servido continua com uma sessão: as conexões esperam umas pelas outras. É
  suficiente para desenvolvimento e testes, mas não para carga concorrente, o que não é necessário fora do ar.
- No ar, cada processo tem um pool pequeno do `pg` (3 conexões). Consultas pesadas do painel leem views
  materializadas, não as tabelas transacionais.
- O motor dá o refresh das views do painel com o privilégio `MAINTAIN` (migration `0007`), sem ser dono delas. Esse
  privilégio só existe a partir do **Postgres 17**: o PGlite já é 17, e o projeto Neon tem de ser criado no 17 ou
  mais novo.
- Na Neon, quem migra é o dono do banco, que não é superusuário (#159). Ele cria os papéis `orv_*` com `CREATEROLE`,
  e desde o Postgres 16 isso o deixa membro de cada um só com `ADMIN`, sem `SET`: o `SET LOCAL ROLE` do motor, do
  gerador e do seed seria recusado, e os gatilhos da aplicação o tratariam como a aplicação. A migration `0028` dá
  ao dono `SET` em cada papel, sem herdar, e os gatilhos passam a reconhecer a aplicação por `USAGE`. O
  `dono-sem-superusuario.test.ts` migra no PGlite como um dono assim, e o job do Postgres de verdade migra e testa
  como `orv_dono_de_teste`, com `CREATEROLE` e `CREATEDB` e sem superusuário.
- O banco do demo nasce no branch `seed` da Neon, pelo workflow manual `seed-neon.yml` (#159), como
  `ORV_AMBIENTE=preview` e com o host da produção em `ORV_HOST_PRODUCAO`: uma URL de produção posta por engano no
  segredo é recusada antes de conectar. A produção (`main`) é filha do `seed` e recebe o mundo pela restauração
  (`restauracao.yml`, ADR-0016).
