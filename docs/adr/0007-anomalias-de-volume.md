# ADR-0007 · Anomalias de volume por z-score robusto, calculadas pelo motor

- **Status:** aceito
- **Data:** 2026-12-16; revisto em 2026-12-25 (#109: a trava de confirmação e o limite 4) em 2026-12-29 (#242: a
  simulação de dia já gravado não avalia o volume) e em 2026-12-29 (#248: o pico não confirmado fica com o próprio dia)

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
2. **Limite:** |z| > **4**, dos dois lados: volume baixo demais também é anomalia. Era 3,5, o valor de referência
   do método, até a trava existir; com ela, cada alarme falso custa uma confirmação, e 4 acha os mesmos picos com
   pouco mais da metade dos alarmes (ver a avaliação).
3. **Histórico mínimo:** com menos de **10** gravações anteriores, nada é marcado.
4. **Volume por dia útil desde a última gravação:** depois de um dia recusado, o movimento acumulado não vira
   alarme.
5. **Um lugar só para a regra:** o motor calcula a avaliação de cada execução (simulação e gravação) em
   `packages/engine/src/anomalias.ts` e a grava em `audit.execucoes.anomalia`. A view
   `analytics.mv_volume_execucoes` só abre esse JSON para o gráfico de controle do painel, com a mediana e a faixa
   normal de cada dia.
6. **Trava de confirmação (#109).** No modo de gravação, uma execução anômala é recusada antes de tocar a CRP, com o
   código de saída **4** (o 2 continua sendo o das outras travas) e a mensagem dizendo qual volume saiu da faixa. O
   funil e os estados do dia ficam na execução, para a conferência mostrar o que o dia faria. Com
   `--confirmar-anomalia "<quem e por quê>"`, o dia é gravado e a confirmação vai para
   `audit.execucoes.anomalia_confirmada_por`; um `CHECK` só a aceita, não vazia, numa gravação concluída de dia
   anômalo. A simulação não tem trava: ela mostra a anomalia antes de alguém decidir.
7. **O agendamento não para.** O código 4 é aviso, não falha: o workflow diário (#139) registra a recusa, avisa o
   operador e segue o calendário. O operador confere o dia e grava com a confirmação, pela linha de comando ou pela
   ação de gravar, até a gravação do dia seguinte. Se ninguém confirmar, nada se perde: o extrato é a foto inteira
   do ERP, e o do dia seguinte traz o movimento, como depois de qualquer dia recusado.
8. **A recusa fica com o dia do pico (#248).** O extrato seguinte traz de novo o pico que a recusa já avaliou, e a
   média por dia útil (item 4) só o dilui aos poucos: sem mais nada, um pico não confirmado recusava os dias seguintes
   também. No ar, o 31/03/2026 foi recusado e ninguém confirmou, e o 01/04 saiu com 64 novos por dia útil, contra uma
   faixa de 12,2 a 47,8. Agora, em cada volume que a última recusa desde a última gravação marcou, o dia desconta o que
   ela contou e é avaliado só pelo movimento novo, por dia útil desde ela (`avaliarVolume`, com `volumesMarcados`). Os
   volumes que ela não marcou seguem por dia útil desde a última gravação: descontá-los zeraria o dia e faria um
   alarme para baixo. A parte descontada fica em `jaAvaliado`, na `anomalia` da execução. Um segundo pico depois
   da recusa continua sendo recusado, e é o caso que pede uma pessoa.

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

No limite do motor, 98 % dos picos são achados, com alarme falso em 0,6 % dos dias comuns (11 de 1.885): cerca de
meia confirmação desnecessária por semente em 120 dias úteis, perto de seis meses de operação. Com 3,5, seria quase
uma (19 alarmes). Acima de 4, a revocação começa a cair (5 perde 6 picos). Um teste em 2 sementes falha se a
revocação no limite cair abaixo de 0,75 ou os alarmes falsos passarem de 5 % dos dias.

A curva acima supõe que alguém confirma cada pico. **O demo sem operador** (#248) é o outro caso: no limite do motor,
ninguém confirma nada, e o dia recusado deixa os novos para o extrato seguinte. Até a #248, a avaliação não media esse
caso. Nas mesmas 20 sementes de 120 dias úteis:

| Cenário sem confirmação           | Picos recusados | Dias comuns recusados logo depois de uma recusa | Outros alarmes falsos |
| --------------------------------- | --------------- | ----------------------------------------------- | --------------------- |
| Antes: só a média por dia útil    | 97 de 100       | 107                                             | 8                     |
| Com o desconto da recusa (item 8) | 97 de 100       | 2                                               | 8                     |

Os 2 que sobram foram avaliados só pelo movimento novo: o dia seguinte saiu fora do normal por conta própria. Um
teste nas sementes 1, 2 e 42 falha se algum dia comum for recusado logo depois de uma recusa; sem o desconto, eram 10.

## Alternativas consideradas

| Opção                                        | Por que não                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Média e desvio padrão                        | Um pico na janela infla o desvio e esconde o pico seguinte; a mediana e o MAD não se deixam levar                                                                               |
| Limite fixo por métrica                      | A regra de negócio proíbe: o volume muda com a carteira e com a época                                                                                                           |
| Calcular o score na view, em SQL             | A regra ficaria em dois lugares (SQL e TypeScript), e a trava de confirmação vai precisar dela no motor, antes do `COMMIT`                                                      |
| Limite 3,5                                   | O valor de referência do método, usado até a trava existir. Com a trava, cada alarme falso custa uma confirmação: 19 em vez de 11 na avaliação, para os mesmos 98 picos achados |
| Gravar e só marcar o dia anômalo             | Seria o mesmo que não ter a trava: a seção 4 pede confirmação antes de gravar                                                                                                   |
| Parar o agendamento até alguém confirmar     | Um alarme falso num fim de semana pararia o demo. Como o extrato do dia seguinte traz o movimento, recusar e seguir não perde nada                                              |
| Modelar a sazonalidade (segunda, fim de mês) | Tiraria parte dos alarmes falsos, mas amarra o motor ao calendário do gerador. Os alarmes que sobram são ~1 % dos dias                                                          |

## Consequências

- `audit.execucoes` ganha a coluna `anomalia` (migration `0009`) e o painel, a `mv_volume_execucoes` (migration
  `0010`), com índice único e `MAINTAIN` para o motor, no refresh depois da gravação (RN-10).
- O gerador mudou: os hashes do ERP, dos extratos, da CRP implantada e da gravação da semente 42 foram atualizados
  de propósito, e `VERSAO_REGRAS` foi para 0.7.0.
- Hoje só o pico de novos é injetado. As outras métricas são vigiadas, mas a avaliação mede só os novos.
- A trava (#109) acrescentou a coluna `anomalia_confirmada_por` (migration `0026`) e o código de saída 4, e
  `VERSAO_REGRAS` foi para 0.12.0. O seed do demo faz o papel do operador: num dia anômalo, a primeira gravação é
  recusada e a segunda grava com a confirmação, e as duas ficam no histórico.
- A simulação de um dia que já tem gravação, nele ou depois (a tela Simular repete o último dia gravado), não avalia
  o volume (#242): o que ela mede é o que sobrou para fazer, e não o movimento do dia. No ar, a re-simulação de
  30/03/2026 saiu com 0 novos e "|z| 22,7", um falso alarme. A `anomalia` fica nula, como na execução recusada antes de
  contar, o Resumo diz "não avaliado", e `VERSAO_REGRAS` foi para 0.13.0. A simulação de dia novo e a gravação não
  mudam.
- O pico não confirmado fica com o próprio dia (#248, item 8): o motor lê a última recusa pelo volume depois da última
  gravação, a avaliação mede também o demo sem operador, e `VERSAO_REGRAS` foi para 0.14.0. A curva com
  confirmação não mudou.
- No ar, um operador simulado (#249) faz o papel da pessoa só para o pico que o gerador plantou: com a variável
  `ORV_OPERADOR_SIMULADO=true`, o agendamento pergunta ao gerador (a semente do ERP e `anomaliaDoDia`, que o motor não
  lê) e grava o dia recusado com a confirmação "Operador simulado do agendamento…". O motor não muda: a trava continua
  recusando sem confirmação, e o alarme que o gerador não explica continua esperando uma pessoa. É o mesmo papel que
  o seed já fazia, mas restrito ao pico plantado.
- Mudou a medida, a janela, o histórico mínimo ou o limite (`PARAMETROS_ANOMALIA`)? Refaça a avaliação e atualize
  este ADR.
