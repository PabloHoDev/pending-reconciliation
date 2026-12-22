# ADR-0012 · Papel próprio para a gestão do cadastro, alcançado só por `SET ROLE`

- **Status:** aceito
- **Data:** 2026-12-20

## Contexto

O cadastro (equipe, carteira e parceiros conhecidos de fora) só nascia na implantação, e nenhuma persona podia
mudá-lo (#113). A RN-13 entrega isso à gestão da CRP: revisar os avisos de parecido, tirar e pôr parceiro na
carteira, trocar e inativar analista. A aplicação conecta ao banco com um login só, membro do `orv_web`, que pode
alterar só os seis campos das equipes em `crp.protocolos` (RN-09). Esse limite é a segunda camada da autorização:
mesmo com um bug no servidor, uma persona de analista não altera o que não é dela.

O cadastro decide quem trabalha cada parceiro e o que nasce no funil (RN-01). Um cadastro errado pode até parar o
motor, se o analista da Central do parceiro não estiver ativo.

## Decisão

**Um papel de grupo próprio, `orv_cadastro`, com o menor privilégio para o cadastro, que o login da aplicação recebe
sem herdar.**

- Permissões por coluna (migration `0017`): lê o cadastro, as regiões e as filiais; inclui analista, parceiro da
  carteira e parceiro de fora; altera só `ativo` do analista, e analistas e `ativo` do parceiro. Não apaga nada, não
  lê os protocolos e não alcança `raw`, `staging`, `erp` nem `analytics`.
- No deploy, `GRANT orv_cadastro TO <login> WITH INHERIT FALSE, SET TRUE` (Postgres 16 ou mais novo). O login continua
  com os privilégios do `orv_web` e nada do cadastro. A ação da gestão, depois de autorizada no servidor, abre a
  transação com `SET LOCAL ROLE orv_cadastro` e diz quem fez em `set_config('orv.usuario', …, true)`.
- Gatilhos fazem a regra no banco, para qualquer papel: o parceiro ativo tem analistas ativos do hub da região e da
  Central e a cidade do hub numa filial da região; o analista que responde por um parceiro ativo não fica inativo.
- Outro gatilho grava cada inclusão e alteração da gestão em `audit.alteracoes_cadastro`, com a linha antes e depois
  e o `orv.usuario`, e recusa a mudança sem ele. Roda com a permissão de quem altera: a gestão só tem `INSERT` na
  trilha.

## Alternativas consideradas

| Opção                                                  | Por que não                                                                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dar ao `orv_web` as colunas do cadastro                | Toda persona de analista passaria a alcançar o cadastro no banco, e só o servidor separaria uma da outra. É o que a RN-09 proíbe                                    |
| Um segundo login, só da gestão                         | Mais um segredo para criar, guardar e trocar, e mais uma conexão no servidor, para o mesmo efeito do `SET ROLE` num login só                                        |
| Login membro do `orv_cadastro` herdando os privilégios | Toda requisição, de qualquer persona, poderia alterar o cadastro: o papel deixaria de ser uma segunda camada                                                        |
| Trilha gravada pela aplicação                          | Uma ação que esquecesse de gravar mudaria o cadastro sem registro. Com o gatilho, a mudança e a trilha entram juntas ou nenhuma                                     |
| Função `SECURITY DEFINER` para cada ação               | Concentra a regra em funções, mas dá ao chamador o poder do dono. As permissões por coluna mais os gatilhos dizem o mesmo com o privilégio de quem chama de verdade |

## Consequências

- O `papeis.test.ts` confere coluna a coluna o que o `orv_cadastro` inclui e altera, que ele não apaga nem lê os
  protocolos, que o login membro sem herdar só alcança o cadastro com `SET ROLE`, e as recusas dos gatilhos.
- A implantação (`orv_engine`) e o dono do banco não entram na trilha do cadastro: o cadastro inicial é o da
  implantação, registrada pelo comando que a roda.
- `crp.parceiro_aliases` (#132, migration `0023`) recebe do `orv_cadastro` só `SELECT` e `INSERT` por coluna, e entra
  na trilha pelo mesmo gatilho. A tela do cadastro passa pelo mesmo limite de taxa das edições das equipes.
- Quando a aplicação tiver logins por pessoa (fora do escopo do demo), o `orv.usuario` passa a ser o login, e este
  ADR é revisto.
