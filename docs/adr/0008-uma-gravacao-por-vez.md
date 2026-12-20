# ADR-0008 · Uma gravação por vez, por trava consultiva na transação

- **Status:** aceito
- **Data:** 2026-12-20

## Contexto

A seção 4 de `negocio-orvalia.md` proíbe gravar um dia anterior ao último gravado: o extrato velho desfaria área,
status e destino dos protocolos. O motor confere isso com uma leitura no começo da transação da gravação
(`executar`, `packages/engine/src/execucao.ts`). O banco garante só **uma gravação por dia** (índice único parcial
em `audit.execucoes`), e não a **ordem** entre dias.

No Postgres do ar (READ COMMITTED), duas gravações de dias diferentes que começam juntas não veem uma à outra: as
duas passam pela leitura e as duas chegam ao `COMMIT`. Se o dia anterior terminar por último, ele desfaz o seguinte.
Na Etapa 7 (#10) isso pode acontecer com o agendamento diário e o operador gravando à mão, ou com uma nova tentativa
depois de um tempo esgotado. O `concurrency` do workflow (ADR-0004, item 7) protege só o agendamento.

## Decisão

1. A transação da gravação começa com `select pg_advisory_xact_lock(20260103)` (`travarGravacao`), **antes** de ler
   o último dia gravado. A segunda gravação espera a primeira terminar, lê o resultado dela e cai na trava de
   sempre: "já gravado" ou "anterior ao último gravado".
2. A trava é da transação: o `COMMIT` ou o `ROLLBACK` a soltam, inclusive quando o processo morre e a conexão cai.
   Não há trava esquecida para limpar.
3. A simulação não pega a trava: não grava na CRP e não precisa esperar uma gravação.
4. A chave é fixa e só do motor (`CHAVE_DA_TRAVA_DE_GRAVACAO`). Todo processo que grave um dia na CRP pega a mesma.
5. A segunda gravação espera, sem tempo limite próprio: o limite é o da execução (`timeout-minutes` do workflow, o
   tempo máximo da função no ar). Uma gravação local leva segundos (ADR-0006).

## Alternativas consideradas

| Opção                                                                        | Por que não                                                                                                                                                                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gatilho em `audit.execucoes` que recusa `gravada` com dia menor que o máximo | Em READ COMMITTED, o gatilho também só vê o que já teve `COMMIT`: duas gravações que chegam juntas ao fim passam as duas. Com a trava, ele não acrescenta nada                                            |
| `SERIALIZABLE` na transação da gravação                                      | Resolve a corrida, mas a segunda gravação falha com erro de serialização em vez de esperar, e o motor teria de repetir a execução inteira. Também encarece a transação de ~40 mil linhas                  |
| `select … for update` numa linha de controle                                 | Faz o mesmo que a trava consultiva, mas exige uma tabela nova só para isso, com permissão de `UPDATE` para o motor                                                                                        |
| `pg_try_advisory_xact_lock`, recusando na hora                               | A segunda gravação terminaria recusada sem saber se a primeira deu certo. Esperando, ela lê o resultado e a recusa diz o motivo de verdade ("já gravado"), ou grava, se a primeira terminou em `ROLLBACK` |

## Consequências

- O motor precisa de `EXECUTE` nas funções `pg_advisory_*`, que o Postgres concede a `PUBLIC`. Nenhuma migration
  revoga.
- **O PGlite não reproduz a corrida.** Ele tem uma conexão só, e a trava consultiva é reentrante na mesma sessão.
  O teste (`trava.test.ts`) prova o que dá para provar num processo: a trava aparece em `pg_locks` enquanto a
  transação dura, como `orv_engine`, e some depois do `COMMIT`; a gravação a pega antes de ler o último dia
  gravado (ordem das consultas, pelo _logger_ do Drizzle); a simulação não a pega. O teste com duas conexões fica
  para quando o driver do Postgres do ar entrar (Etapa 7, #10).
- A #90 (gravação tolerante às edições das equipes) parte daqui: as tentativas depois de um conflito de versão rodam
  em savepoints da mesma transação, com a trava pega uma vez, e nenhuma outra gravação entra no meio
  ([ADR-0009](0009-gravacao-tolerante-a-edicoes.md)).
