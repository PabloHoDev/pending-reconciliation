# ADR-0017 · Deploy na Vercel com o login da aplicação, e migrations pelo GitHub Actions

- **Status:** aceito, com a emenda de 28/12/2026 (no fim)
- **Data:** 2026-12-26

## Contexto

O demo vai para a Vercel, com o banco na Neon, e ganha um preview por PR (#138). Quatro fatos limitam o desenho:

- a integração Neon-Vercel (a gerenciada pela Neon) injeta `DATABASE_URL` de um papel escolhido na configuração e cria
  o branch `preview/<branch do git>` a partir do branch padrão do projeto quando a Vercel faz o deploy do preview. O
  branch padrão é o `seed` (ADR-0016);
- a Vercel não separa variável de build de variável da aplicação: o que o build vê, a função também vê;
- a restauração semanal volta o `main` ao estado do `seed`, esquema incluído (ADR-0016). Uma migration aplicada só no
  `main` some na restauração seguinte;
- o deploy do código e a migration não acontecem no mesmo instante. Por um momento, o código novo roda com o esquema
  velho, ou o contrário.

O caminho que a documentação da integração sugere, migrar no comando de build, exigiria a URL do dono do banco na
Vercel, ao alcance da aplicação. Isso desfaria o menor privilégio do ADR-0004: as permissões por coluna, os papéis de
cada ação e a trilha. Além disso, o branch herda os papéis do pai, e a documentação não garante que a senha do dono
mude de um branch para outro: a URL do dono de um preview pode valer também na produção.

## Decisão

1. **A Vercel só conhece o `orv_app`.** A integração é configurada com o papel `orv_app`, criado no `seed` (ADR-0016)
   e herdado por todo branch. Ele herda o `orv_web` e alcança `orv_cadastro`, `orv_simulacao` e `orv_operador` só por
   `SET ROLE` (ADR-0012, ADR-0013). A aplicação usa a URL com o pooler. O `SET LOCAL ROLE`, o
   `set_config(…, true)` e a trava `pg_try_advisory_xact_lock` valem só dentro da transação, como o pooler em modo
   de transação exige.
2. **As migrations rodam no GitHub Actions**, como o dono de cada branch, com a URL pedida à API da Neon na hora
   (`GET /connection_uri`, `scripts/url-do-dono.ts`). Nenhuma senha do dono fica guardada; o segredo é a chave da API.
   - `migrations.yml`, no push na `main` que mexe em `packages/db/drizzle`: primeiro o `seed`, depois o `main`. O
     job está no environment `production` e no grupo de concorrência do agendamento e da restauração.
   - `migrations-preview.yml`, no PR que mexe nas migrations: espera a integração criar o `preview/<branch>` (até 15
     minutos) e migra esse branch. Fica fora o PR de fork e do Dependabot, que não recebem segredos.
3. **Toda migration funciona com o código anterior.** Coluna, tabela e permissão novas entram antes do código que as
   usa; remover ou renomear vem num PR seguinte, depois que o código novo estiver no ar (expandir e contrair).
4. **Nenhum workflow com segredo da Neon roda script de instalação de dependência** (`npm ci --ignore-scripts`), e o
   segredo só entra depois da instalação. Só o `esbuild`, de desenvolvimento, tem script de instalação, e os
   comandos do banco rodam com o `node` puro. O `scripts/workflows.test.ts` confere essas regras, o environment e a
   condição de cada job.
5. **O host com o pooler conta como o direto.** A aplicação usa `ep-…-pooler.…` e as migrations, `ep-….…`: o
   `decidirConexao` compara os dois sem o `-pooler`, para a URL da produção rotulada como preview ser recusada nas duas
   formas (ADR-0002).

## Alternativas consideradas

| Alternativa                                                    | Por que não                                                                                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrar no build da Vercel (`db:migrate && next build`)         | A URL do dono ficaria nas variáveis da aplicação; e o `seed` não seria migrado, e a restauração desfaria o esquema do `main`.                   |
| Integração com o papel do dono e `SET ROLE` na aplicação       | O menor privilégio passaria a depender só do código: um defeito ou uma injeção agiria como dono.                                                |
| Guardar a URL do dono de cada branch nos segredos              | Uma senha por branch para trocar à mão, e o preview nasce no deploy, sem segredo pronto.                                                        |
| O workflow do PR cria o branch do preview, em vez de esperá-lo | A documentação da integração gerenciada pela Neon não diz se ela reaproveita um branch com o mesmo nome: dois branches, ou um deploy sem banco. |
| Migrar só o `seed` e restaurar o `main` em seguida             | Cada migration apagaria as edições dos visitantes e voltaria o calendário.                                                                      |

## Consequências

- O `orv_app` tem que existir no `seed` antes de conectar a integração, que exige o papel ativo.
- A chave da API fica nos environments `production` e `preview`. O do `preview` não tem restrição de branch, porque
  cada PR tem o seu, e a Neon não tem chave por branch. Na prática, quem abre PR no próprio repositório alcança essa
  chave, e isso é aceitável num projeto de uma pessoa só. Fork e Dependabot não a recebem.
- Num PR com migration, o preview pode abrir antes do esquema novo, enquanto o job espera o branch e migra. Recarregar
  resolve.
- A migration que quebra o código anterior é defeito, mesmo que o PR passe: a revisão confere o item 3.
- O `seed-neon.yml` (#159) continua com a `NEON_SEED_URL` guardada no environment `seed`. Passá-lo para a URL pedida
  à API é pequeno, mas fica fora deste ADR.

## Emenda (28/12/2026): sem a integração da Neon

No deploy, a integração gerenciada pela Neon não estava mais disponível pelo console da Neon: o botão leva ao
Marketplace da Vercel, e a integração de lá (a gerenciada pela Vercel) cria um banco Neon novo e vazio, numa
organização separada, com as variáveis do dono desse banco. As duas coisas contrariam o item 1. O banco criado assim
foi apagado, e o desenho mudou em três pontos:

- **A `DATABASE_URL` da produção é cadastrada à mão na Vercel**, só no ambiente Production: o `orv_app` no host do
  `main` com o pooler, com `sslmode=require`. O item 1 continua valendo, sem a integração no meio. A senha do
  `orv_app` fica fora do repositório, no gerenciador de senhas do dono.
- **Os previews ficam sem banco** até o GitHub Actions criar um branch da Neon por PR e entregar a URL à Vercel só
  para a branch do PR (#228). Até lá, as telas que consultam o banco dão erro no preview, e o `migrations-preview.yml`
  esgota a espera num PR com migration (o job não é obrigatório).
- **As funções rodam em São Paulo** (`"regions": ["gru1"]` no `apps/web/vercel.json`), a região da Neon. No padrão da
  Vercel (`iad1`), cada consulta cruzava o continente: o painel levava 3,3 s e passou a 1,1 s (#212).

A trava do ADR-0002 pegou no ar um engano de configuração: com o `ORV_HOST_PRODUCAO` de outro branch, a produção
recusou a `DATABASE_URL` em vez de conectar.
