# ADR-0007 · Anomalias de volume por z-score robusto, calculadas pelo motor

- **Status:** aceito
- **Data:** 2026-12-16

## Contexto

A seção 4 de `negocio-orvalia.md` pede que o volume fora do normal (novos, mudanças, concluídos, devoluções) seja
detectado pelo histórico das execuções, e não por limite fixo. O volume da Orvalia tem sazonalidade (segunda-feira e
fim de mês recebem mais repasses) e dias que o motor recusa (extrato filtrado ou velho): o extrato seguinte traz o
movimento de dois dias. Uma média com desvio padrão se deixa levar pelos próprios picos que deveria apontar.

Para medir a detecção é preciso saber quais dias são anômalos. O gerador passa a injetar um **pico de novos** por
mês: num dia útil sorteado pela semente (nunca o primeiro do mês, nem um dia que as travas recusam), o ERP recebe o
triplo dos repasses novos. O dia vai para o gabarito (`anomalia: "pico_de_novos"`).

## Decisão

1. **Medida:** z-score robusto de Iglewicz e Hoaglin, `0,6745 × (x − mediana) / MAD`, sobre as últimas **20**
   gravações. Sem MAD (metade ou mais dos valores iguais), o desvio absoluto médio × 1,2533 faz o papel; sem variação
   nenhuma, não há score.
2. **Limite:** |z| > **3,5**, dos dois lados: volume baixo demais também é anomalia.
3. **Histórico mínimo:** com menos de **10** gravações anteriores, nada é marcado.
4. **Volume por dia útil desde a última gravação:** depois de um dia recusado, o movimento acumulado não vira
   alarme.
5. **Um lugar só para a regra:** o motor calcula a avaliação de cada execução (simulação e gravação) em
   `packages/engine/src/anomalias.ts` e a grava em `audit.execucoes.anomalia`. A view
   `analytics.mv_volume_execucoes` só abre esse JSON para o gráfico de controle do painel, com a mediana e a faixa
   normal de cada dia.
6. **Só detecção, por enquanto.** A seção 4 também diz que uma execução anômala é gravada só com confirmação. Essa
   trava muda o agendamento diário (Etapa 7): um dia anômalo pararia o cron até alguém confirmar. Fica para uma
   decisão própria (#109).

## Avaliação

`npm run avaliar:anomalias -- --sementes 20 --dias 120` (~4 min). Para ser rápida, a avaliação não roda o motor: o
volume de novos de cada dia é o de repasses novos da carteira no ERP, com os dias recusados acumulando para o
seguinte. A detecção é a mesma função do motor. Dos 1.985 dias com histórico suficiente, 100 têm pico:

| Limiar | Picos achados | Alarmes falsos | Picos perdidos | Precisão | Revocação |
| ------ | ------------- | -------------- | -------------- | -------- | --------- |
| 2,5    | 99            | 66             | 1              | 0,600    | 0,990     |
| 3,0    | 98            | 34             | 2              | 0,742    | 0,980     |
| 3,5    | 98            | 19             | 2              | 0,838    | 0,980     |
| 4,0    | 98            | 11             | 2              | 0,899    | 0,980     |
| 5,0    | 94            | 2              | 6              | 0,979    | 0,940     |
| 6,0    | 92            | 0              | 8              | 1,000    | 0,920     |

No limite do motor, 98 % dos picos são achados, com alarme falso em ~1 % dos dias comuns (19 de 1.885). Um teste em 2 sementes falha se a revocação no limite cair abaixo de 0,75 ou os alarmes falsos
passarem de 5 % dos dias.

## Alternativas consideradas

| Opção                                        | Por que não                                                                                                                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Média e desvio padrão                        | Um pico na janela infla o desvio e esconde o pico seguinte; a mediana e o MAD não se deixam levar                                                                                                           |
| Limite fixo por métrica                      | A regra de negócio proíbe: o volume muda com a carteira e com a época                                                                                                                                       |
| Calcular o score na view, em SQL             | A regra ficaria em dois lugares (SQL e TypeScript), e a trava de confirmação vai precisar dela no motor, antes do `COMMIT`                                                                                  |
| Limite 4,0                                   | Na avaliação, a mesma revocação com menos alarmes falsos. Fica 3,5, o valor de referência do método, até a trava existir: aí um alarme falso passa a custar uma confirmação, e o limite volta à mesa (#109) |
| Modelar a sazonalidade (segunda, fim de mês) | Tiraria parte dos alarmes falsos, mas amarra o motor ao calendário do gerador. Os alarmes que sobram são ~1 % dos dias                                                                                      |

## Consequências

- `audit.execucoes` ganha a coluna `anomalia` (migration `0009`) e o painel, a `mv_volume_execucoes` (migration
  `0010`), com índice único e `MAINTAIN` para o motor, no refresh depois da gravação (RN-10).
- O gerador mudou: os hashes do ERP, dos extratos, da CRP implantada e da gravação da semente 42 foram atualizados
  de propósito, e `VERSAO_REGRAS` foi para 0.7.0.
- Hoje só o pico de novos é injetado. As outras métricas são vigiadas, mas a avaliação mede só os novos.
- Mudou a medida, a janela, o histórico mínimo ou o limite (`PARAMETROS_ANOMALIA`)? Refaça a avaliação e atualize
  este ADR.
