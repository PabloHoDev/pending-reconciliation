# Como contribuir

O projeto segue o fluxo de uma equipe de produto: tudo começa numa issue e entra na `main` por Pull Request.

## Fluxo

1. **Issue primeiro.** Toda mudança tem uma issue com o problema e o critério de pronto. Ela anda no quadro:
   Backlog → Em andamento → Em revisão → Feito.
2. **Branch a partir da `main` atualizada**, no formato `tipo/descricao-curta`:
   `feat/`, `fix/`, `refactor/`, `test/`, `docs/`, `chore/`, `ci/`, `perf/`, `hotfix/`. Uma branch trata de um
   assunto só.
3. **Commits** em [Conventional Commits](https://www.conventionalcommits.org/pt-br/), em português, no imperativo
   e agrupados por assunto:

   ```
   feat(engine): aplica o funil de novos protocolos (RN-01)
   fix(web): impede o hub de editar protocolo de outra região
   ```

   Escopos usados: `engine`, `synth`, `db`, `web`, `analytics`, `ci`, `docs`, `adr`, mais `lint`, `deps`, `deps-dev` e
   `dependabot`. A lista fica em [scripts/pr.ts](scripts/pr.ts); escopo novo entra ali e aqui.

4. **Pull Request** com o template preenchido, `Closes #N` e o CI verde. A entrada é por _Squash and merge_, e a
   branch é apagada depois. O título do PR vira a mensagem do commit na `main`, por isso segue as mesmas regras dos
   commits, e o corpo vira o corpo dele. O check "Título e corpo do PR" recusa título fora de Conventional Commits,
   seção do template sem texto, `Closes #` sem número e assinatura de ferramenta no corpo (#178); ao editar o PR, ele
   roda de novo.
   A proteção da `main` exige seis checks verdes: "Format, lint, typecheck, testes e build", "Postgres de verdade
   (driver pg)", "Ponta a ponta (Playwright)", "Segredos (Gitleaks)", "Termos sensíveis" e "Título e corpo do PR"
   (#88, #173). Job novo que deva barrar o merge entra no ruleset "Proteção da main", com o nome exato do job.
5. **Releases:** ao fechar um marco do [roteiro](docs/roadmap.md), sai uma tag SemVer (`v0.1.0`) com release notes.
   Entre uma release e outra, a raiz e os pacotes têm a versão em preparo com `-dev` (`0.9.0-dev`), a mesma em todos:
   é ela que cada execução grava em `audit.execucoes.versao_motor`. O PR da release tira o `-dev`, a tag sai do commit
   dele na `main`, e o PR seguinte já abre a próxima versão (`1.0.0-dev`). O `versoes.test.ts` confere.

## Regras que não se negociam

- **Só dados sintéticos.** Nenhum dado, nome, coluna ou status de sistema real entra no repositório, nem
  "anonimizado". Tudo vem de `packages/synth`.
- Nada de push direto na `main`, force-push em branch compartilhada nem `--no-verify`. Force-push só na própria
  branch, com `--force-with-lease`.
- Segredos só em variáveis de ambiente. `.env*` está no `.gitignore`, e o `.env.example` lista as variáveis sem
  valor. O CI roda o Gitleaks em todo PR. Um segredo exposto é tratado como vazado: revogar e gerar outro.
- Toda regra de negócio tem teste com o ID dela (`RN-xx`). Um bug corrigido ganha um teste que o reproduz.
- Uma mudança de decisão de arquitetura vem com um ADR em `docs/adr/NNNN-titulo.md`.

## Antes de cada push

O repositório é público. Antes de enviar uma branch:

- [ ] `npm run check` verde.
- [ ] `npm run check:termos:historico` limpo: busca os termos da lista local (`.sensitive-terms.txt`, fora do Git)
      nos arquivos, em todo o histórico e nas mensagens de commit, sem mostrar o termo na saída, e recusa assinatura
      de ferramenta nas mensagens dos commits que ainda não estão na `main`.
- [ ] Nenhum `.xlsx`, `.csv` ou log que não tenha saído do `packages/synth`.
- [ ] Notebooks com as saídas limpas ou geradas só a partir do sintético.
- [ ] Prints e GIFs só da aplicação rodando com dados sintéticos.

### A lista de termos

Um termo por linha; linhas vazias e começadas por `#` são ignoradas. Acento e caixa não importam. Para siglas
curtas, `=SIGLA` casa só com a palavra inteira. Sem a lista, ou com ela vazia, a busca falha em vez de passar.

O CI roda a mesma busca no job "Termos sensíveis", com a lista vinda do segredo `SENSITIVE_TERMS` do repositório (o
mesmo formato do arquivo), e soma o título e o corpo do PR. Ele é a rede, não o lugar da busca: quando o CI roda, o
push já publicou a branch. PR de fork ou do Dependabot não recebe o segredo, pula a busca e a deixa para a `main`.
Mudou a lista local, atualize o segredo do arquivo, sem colar o conteúdo em lugar nenhum:

```bash
gh secret set SENSITIVE_TERMS < .sensitive-terms.txt
```

Para rodar a busca automaticamente antes de cada push, ative o hook uma vez por clone:

```bash
git config core.hooksPath .githooks
```

## Ambientes

| Ambiente        | Banco                                                                  | Deploy                |
| --------------- | ---------------------------------------------------------------------- | --------------------- |
| Local           | PGlite em `.pglite/`, servido por `npm run db:servir` para a aplicação | `npm run dev`         |
| Preview         | Sem banco por enquanto (branch Neon por PR em #228)                    | Automático a cada PR  |
| Produção (demo) | Branch Neon `main`                                                     | Só a partir da `main` |

A produção está no ar desde 28/12/2026, em https://orvalia-crp.vercel.app, com o banco no branch `main` da Neon. O
preview de cada PR tem a aplicação, mas ainda não tem banco (#228). Em todos os ambientes os dados são sintéticos,
gerados pela semente.

Seed, testes e experimentos **nunca** rodam contra produção.

O banco do demo nasce no branch `seed` da Neon, pelo workflow manual "Seed do demo na Neon"
(`.github/workflows/seed-neon.yml`, #159). Ele migra como o dono do banco e roda o `npm run seed` como
`ORV_AMBIENTE=preview`, só na `main`. O tamanho depois do `VACUUM FULL` sai no resumo da rodada. Dois segredos do
environment `seed` (restrito à `main` em Deployment branches), que só o dono do repositório cria:

- `NEON_SEED_URL`: a conexão **direta** (o host sem `-pooler`) do dono do branch `seed`, com `sslmode=require`. Nunca
  vai para a Vercel nem para um `.env`.
- `NEON_HOST_PRODUCAO`: o host do branch `main`. Com ele, o `decidirConexao` recusa uma URL de produção rotulada como
  preview (ADR-0002).

O seed só roda num banco vazio, e o mundo sai sempre igual da semente: refazer o `seed` é raro (ADR-0016). O `main`
(produção) recebe o mundo pela restauração, nunca por este workflow.

### Branches da Neon e implantação (ADR-0016, ADR-0017)

O `seed` é o pai e o `main` é filho dele, sem filhos próprios: os previews por PR nascem do `seed`. A ordem, uma vez:

1. Criar o projeto no Postgres 17, em `sa-east-1`, e renomear o branch padrão para `seed`.
2. Criar o branch `main` a partir do `seed`, ainda vazio. O padrão continua sendo o `seed`: os previews nascem do
   branch padrão.
3. Criar o environment `seed`, restrito à `main`, guardar nele `NEON_SEED_URL` e `NEON_HOST_PRODUCAO` (o host do
   `main`) e rodar "Seed do demo na Neon".
4. No SQL Editor, **no branch `seed`**, criar os logins (`orv_agendamento`, no runbook do agendamento, e `orv_app`,
   abaixo): login criado no `main` some na primeira restauração.
5. Guardar a chave da API (`NEON_API_KEY`, de preferência só deste projeto) no environment `production` e o ID do
   projeto na variável `NEON_PROJECT_ID`, e disparar "Restauração do demo": o `main` recebe o mundo e os logins.
6. Criar o environment `preview`, sem restrição de branch, com `NEON_API_KEY` e `NEON_HOST_PRODUCAO`, para o
   workflow "Migrations do preview".
7. Na Vercel, importar o repositório com o _Root Directory_ `apps/web`. **Não** instalar a integração da Neon pelo
   Marketplace: ela cria um banco novo, com o dono (emenda do ADR-0017). A `DATABASE_URL` entra à mão no passo 8.
   A Vercel não recebe a URL do dono, e nenhum comando de build migra (ADR-0017).
   A instalação vem do `apps/web/vercel.json`: `npm ci --ignore-scripts` na raiz do monorepo, porque o `npm install`
   de dentro do `apps/web` só instala as dependências dele, sem o TypeScript e o Vitest da raiz, e o build falha. O
   Node vem do `engines` do `apps/web/package.json` (24). Deixe o _Install Command_ do painel no padrão.
   As funções rodam em São Paulo (`"regions": ["gru1"]` no mesmo arquivo), a região da Neon: no padrão da Vercel
   (`iad1`, Washington), cada consulta cruzaria o continente, e o painel levava 3,3 s.
8. Preencher as variáveis da Vercel (tabela abaixo), cada uma só no ambiente da sua coluna, fazer o redeploy da
   `main` e conferir os cabeçalhos no ar (#142). Variável alterada só vale no deploy seguinte. Se a produção recusar
   a conexão, o log de execução da Vercel diz por quê: o `decidirConexao` nunca mostra a URL.
9. Ligar o login do operador (ADR-0014), sempre pelo domínio de produção (`orvalia-crp.vercel.app`):
   - **OAuth App**, não GitHub App: em _Settings → Developer settings → OAuth Apps → New OAuth App_
     (`github.com/settings/applications/new`). _Homepage_ é o domínio de produção, e o endereço de retorno
     (_Authorization callback URL_, ou _Redirect URIs_ no formulário novo) é `https://orvalia-crp.vercel.app/operador/retorno`,
     sem curinga. O `redirect_uri` sai da origem do pedido: pelo endereço de um deploy
     (`pending-reconciliation-<hash>-….vercel.app`), o GitHub recusa o retorno. O _Client ID_ vai para
     `AUTH_GITHUB_ID`, e o _client secret_, gerado uma vez, para `AUTH_GITHUB_SECRET`.
   - `OPERATOR_GITHUB_ID`: o ID numérico da conta, de `gh api user --jq .id`. O login muda de nome; o ID, não.
   - `ORV_ACOES_TOKEN`: _fine-grained token_ só deste repositório, com _Actions: read and write_ (e o _Metadata:
     read_ obrigatório), validade de um ano e a renovação na #200. É ele que dispara gravar, avançar e restaurar.
   - Redeploy e conferência: entrar em `/operador` e clicar em "Gravar o dia". A rodada aparece em _Actions_ em
     segundos; a mensagem embaixo do botão diz quando o GitHub recusou o token (401/403) ou as entradas (422).

O login da aplicação, no SQL Editor do branch `seed`, com uma senha gerada na hora:

```sql
CREATE ROLE orv_app LOGIN PASSWORD '<gerada>';
GRANT orv_web TO orv_app;                                                       -- herdando: a leitura e as edições
GRANT orv_cadastro, orv_simulacao, orv_operador TO orv_app WITH INHERIT FALSE, SET TRUE; -- só por SET LOCAL ROLE
```

| Variável da Vercel                      | Produção                                                      | Preview                                    |
| --------------------------------------- | ------------------------------------------------------------- | ------------------------------------------ |
| `DATABASE_URL`                          | `orv_app` no host do `main` com `-pooler` e `sslmode=require` | ainda nenhuma (#228)                       |
| `ORV_AMBIENTE`                          | `producao`                                                    | `preview`                                  |
| `ORV_HOST_PRODUCAO`                     | host do `main` (com ou sem `-pooler`)                         | o mesmo                                    |
| `SESSION_SECRET`, `RATE_LIMIT_SECRET`   | 32 bytes aleatórios em base64 (`openssl rand -base64 32`)     | outros, gerados para o preview             |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`  | do OAuth App de produção                                      | vazios: o login do operador fica desligado |
| `OPERATOR_GITHUB_ID`, `ORV_ACOES_TOKEN` | o ID numérico do operador e o token das ações                 | vazios                                     |

**Migrations no ar.** Ninguém migra à mão. O push na `main` que traz migration roda "Migrations no ar"
(`migrations.yml`): primeiro o `seed`, depois o `main`, no grupo de concorrência do agendamento. O PR com migration roda
"Migrations do preview" (`migrations-preview.yml`), que espera a integração criar o `preview/<branch>` e o migra. Toda
migration funciona com o código anterior, porque o deploy e a migration rodam ao mesmo tempo: coluna, tabela e
permissão novas entram antes do código que as usa; remover ou renomear vem num PR seguinte.

### Restauração do demo (runbook)

O workflow "Restauração do demo" (`.github/workflows/restauracao.yml`, #140) roda aos domingos às 06:00 de Brasília
e pelo "Restaurar agora" do operador. Ele volta o `main` ao estado atual do `seed` pela API da Neon e espera as
operações terminarem. A URL de conexão não muda, e as conexões abertas caem e voltam em seguida. O calendário volta ao
último dia do seed, e o agendamento diário continua dali.

| Resultado                                   | O que fazer                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Restaurado                                  | Nada. O painel mostra o último dia do seed.                                              |
| Recusado: o `main` tem filhos               | Apagar os branches filhos do `main` (ou recriá-los do `seed`) e disparar de novo.        |
| Recusado: HTTP 401/403 ou faltam segredos   | Conferir a `NEON_API_KEY` e a `NEON_PROJECT_ID`.                                         |
| Recusado: a operação falhou ou não terminou | Ver a operação no console da Neon antes de disparar de novo: o pedido não é idempotente. |

### Agendamento diário (runbook)

O workflow "Agendamento diário" (`.github/workflows/agendamento.yml`, #139) roda de segunda a sexta às 06:15 de
Brasília, na `main`: o gerador avança o ERP um dia (`synth --advance`), e o motor grava o dia na CRP e atualiza o
painel. O extrato passa de uma etapa à outra pelo banco (ADR-0015). A tela do operador dispara as mesmas etapas,
`avancar` e `gravar`, uma de cada vez.

**Preparar, uma vez (dono do repositório).** No SQL Editor da Neon, no branch `seed` (ADR-0016), com uma senha
gerada na hora:

```sql
CREATE ROLE orv_agendamento LOGIN PASSWORD '<gerada>';
GRANT orv_engine TO orv_agendamento;                               -- herdando: o VACUUM da janela usa o login (#96)
GRANT orv_synth TO orv_agendamento WITH INHERIT FALSE, SET TRUE;   -- só por SET ROLE, no avanço
```

No GitHub, o environment `production` restrito à `main` (Deployment branches), com os segredos
`NEON_AGENDAMENTO_URL` (a conexão direta desse login) e `NEON_HOST_PRODUCAO` (o host do branch `main`). Por fim, a
variável do repositório `ORV_AGENDAMENTO_ATIVO=true`: sem ela, o horário agendado não roda nada (antes do deploy, cada
dia útil seria uma falha), e só o disparo manual funciona. Para pausar o agendamento, apague a variável.

**Operador simulado (#249).** Com a variável do repositório `ORV_OPERADOR_SIMULADO=true`, o dia recusado pelo volume
(código 4) é gravado na mesma rodada quando o pico foi plantado pelo gerador: o workflow pergunta ao gerador
(`npm run synth -- --confirmacao-simulada --date AAAA-MM-DD`, como `orv_synth`) e grava de novo com a confirmação
"Operador simulado do agendamento…", que fica em `audit.execucoes.anomalia_confirmada_por`. Um volume fora do normal
que o gerador não plantou continua esperando uma pessoa, e uma confirmação enviada por quem disparou vale no lugar da
dele. Sem a variável, todo código 4 espera o operador. No ar, a variável fica ligada: ninguém confirma todo dia útil, e
cada pico seria um dia sem gravação.

**Ler o resultado.** O resumo da rodada diz o que houve com o dia:

| Resultado                                     | O que fazer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gravado                                       | Nada.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Aviso: recusado pelas travas (código 2)       | Nada: é o extrato velho ou filtrado do demo. O avanço seguinte roda normalmente.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Aviso: painel pendente (código 3)             | Nada: o próprio job roda `npm run painel` em seguida. Se ele também falhar, o job falha.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Aviso: volume fora do normal (código 4, #109) | A rodada fica verde e o GitHub não avisa: a tela do operador mostra o dia esperando confirmação (#236). Conferir o dia no painel e, se o volume estiver certo, gravar pela tela com o motivo (10 a 120 caracteres), que vai com a sua conta para `audit.execucoes.anomalia_confirmada_por`. O prazo é o próximo avanço; depois dele, o movimento entra no dia seguinte, que desconta o pico já avaliado (ADR-0007, #248). Com o operador simulado ligado, só chega aqui o volume que o gerador não plantou. |
| Falha (erro do motor ou avanço recusado)      | O GitHub avisa por e-mail. Ler o log e corrigir; depois, disparar só a etapa que faltou.                                                                                                                                                                                                                                                                                                                                                                                                                    |

**Nunca use "Re-run" numa rodada do dia completo** que já passou do avanço: ela avançaria o ERP mais um dia. Se o
avanço passou e a gravação falhou, dispare só `gravar`; se o próprio avanço falhou, dispare `dia` de novo.

### Conferência dos segredos e papéis do ar (#232)

O repositório não mostra o que está nos painéis da Vercel e da Neon. Uma vez depois de cada mudança de segredo ou
de login, e na troca anual dos segredos (#200), confira os quatro itens abaixo e registre a data e o resultado no
relatório da auditoria (`docs/auditoria-de-seguranca.md`). Nunca copie um valor para o relatório, para uma issue ou para
o chat.

1. **Vercel** (_Settings → Environment Variables_): cada variável só no ambiente da coluna da tabela acima. O
   `SESSION_SECRET` e o `RATE_LIMIT_SECRET` do preview são diferentes dos da produção. Compare os valores pelo olho
   do painel, sem copiá-los.
2. **Neon, chave** (_Organization settings → API keys_): a `NEON_API_KEY` dos workflows tem o escopo deste projeto,
   e não da organização inteira.
3. **Neon, papéis**: no SQL Editor, rode a consulta abaixo **no branch `seed`** e depois **no `main`**. O resultado
   tem que ser igual ao da tabela, linha por linha. Uma linha a mais (por exemplo, `neon_superuser`) ou um `sim`
   no lugar errado é alcance demais: revogue (`REVOKE … FROM …`) no `seed` e restaure o `main`.
4. **GitHub**: o `ORV_ACOES_TOKEN` é _fine-grained_, só deste repositório, com _Actions: read and write_ e
   _Metadata: read_, e nada mais (_Settings → Developer settings → Personal access tokens → Fine-grained tokens_).

```sql
-- conferencia-dos-papeis
select m.rolname as login,
       coalesce(p.rolname, '(nenhum)') as papel,
       case when a.inherit_option then 'sim' else 'não' end as herda,
       case when a.set_option then 'sim' else 'não' end as por_set,
       case when a.admin_option then 'sim' else 'não' end as admin,
       case when m.rolsuper or m.rolcreaterole or m.rolcreatedb or m.rolbypassrls or m.rolreplication
            then 'sim' else 'não' end as atributo_de_dono
from pg_roles m
left join pg_auth_members a on a.member = m.oid
left join pg_roles p on p.oid = a.roleid
where m.rolname in ('orv_app', 'orv_agendamento')
order by 1, 2;
```

| login           | papel         | herda | por_set | admin | atributo_de_dono |
| --------------- | ------------- | ----- | ------- | ----- | ---------------- |
| orv_agendamento | orv_engine    | sim   | sim     | não   | não              |
| orv_agendamento | orv_synth     | não   | sim     | não   | não              |
| orv_app         | orv_cadastro  | não   | sim     | não   | não              |
| orv_app         | orv_operador  | não   | sim     | não   | não              |
| orv_app         | orv_simulacao | não   | sim     | não   | não              |
| orv_app         | orv_web       | sim   | sim     | não   | não              |

O `scripts/conferencia-dos-papeis.test.ts` cria os dois logins com os comandos deste documento, roda a consulta no
PGlite e compara com a tabela: mudou um, mude o outro.
