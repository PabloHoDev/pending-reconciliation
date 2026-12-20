# ADR-0010 · Previsão de backlog: o ingênuo, com o erro medido

- **Status:** aceito
- **Data:** 2026-12-20

## Contexto

O painel da CRP mostra o backlog (os protocolos no acompanhamento) por região, e a Etapa 5 pede uma previsão dele
com o erro medido (#8, #122). A série é curta e diária: um ponto por gravação, ~250 por ano, menos os dias que as
travas recusam. O backlog sobe com os protocolos novos da carteira (com sazonalidade de segunda-feira e fim de mês e
um pico por mês) e desce com as conclusões, que seguem a cadeia de Markov do ERP.

Para comparar modelos é preciso muitas séries longas, e o motor grava um dia em ~6 s. A avaliação usa então a série
que a CRP teria, tirada direto do gerador (`seriesDoGerador`): a carga inicial, o funil da RN-01 (área e status do
funil, depósito no ano da base atual), o arquivo da RN-06 (quem conclui não volta) e os dias recusados, que não
viram ponto. Ficam de fora as devoluções das equipes e os defeitos de linha. Conferida contra o seed da semente 42
(12 dias gravados pelo motor), a série do gerador fica ~0,8 % acima da real, com a diferença quase constante, e a
variação de um dia para o outro é a mesma (por exemplo −36 e −27 protocolos em 06/01, +41 e +47 no pico de 19/01).

## Decisão

1. **O backlog é uma foto da gravação.** Ao fim de cada gravação, já com o dia aplicado, o motor conta os
   protocolos no acompanhamento por região e grava em `audit.execucoes.backlog`, com a previsão. A série é a sequência
   dessas fotos; um dia recusado não tem foto.
2. **Modelo: o ingênuo** (amanhã igual a hoje), para cada região e para o total, de 1 a **10 dias úteis** à frente.
3. **O erro vai junto.** Cada ponto previsto traz o erro absoluto médio que o modelo teve naquele horizonte na
   própria série (backtest com origem móvel, a partir de **10** gravações). Com menos de 10 gravações, não há
   previsão.
4. **Um lugar só para a regra**, como no ADR-0007: os modelos e o backtest ficam em
   `packages/engine/src/previsao.ts`; `analytics.mv_backlog_diario` e `analytics.mv_previsao_backlog` só abrem o JSON
   que o motor gravou. O schema `analytics` continua só leitura para todos os papéis.

A escolha saiu de `npm run avaliar:previsao -- --sementes 20 --dias 120`: 20 sementes, 110 dias gravados por série,
backlog total médio de 1.673 protocolos, erro medido a partir da 10ª gravação. Uma seleção da comparação (41
modelos):

| Modelo (backlog total)          | MAE 1 dia | MAE 5 dias | MAE 10 dias | MAPE 10 dias | Erro médio ÷ ingênuo |
| ------------------------------- | --------: | ---------: | ----------: | -----------: | -------------------: |
| **Ingênuo**                     |      11,1 |       28,8 |        36,7 |       2,21 % |            **1,000** |
| Suavização simples (α 0,8)      |      11,5 |       28,7 |        36,5 |       2,20 % |                1,000 |
| Suavização simples (α 0,5)      |      13,8 |       28,8 |        36,0 |       2,17 % |                1,024 |
| Holt (α 0,8, β 0,05, φ 0,8)     |      11,5 |       29,0 |        37,3 |       2,25 % |                1,015 |
| Holt (α 0,5, β 0,1, φ 0,9)      |      13,4 |       30,0 |        39,8 |       2,40 % |                1,086 |
| Suavização simples (α 0,2)      |      20,2 |       30,2 |        35,6 |       2,15 % |                1,120 |
| Ingênuo sazonal (5 dias úteis)  |      29,1 |       28,8 |        36,7 |       2,21 % |                1,234 |
| Holt com tendência reta (β 0,3) |      14,5 |       39,7 |        66,9 |       4,02 % |                1,580 |

Por região, a ordem é a mesma: o ingênuo erra 1,9, 4,3 e 5,8 protocolos em 1, 5 e 10 dias (2,0 %, 4,9 % e 6,7 %), e
o melhor dos outros empata com ele.

**Leitura.** Nenhum modelo bate o ingênuo. O backlog anda como um passeio aleatório: as entradas e as conclusões se
equilibram, e o que sobra de um dia para o outro não tem tendência que dure. A tendência do Holt pega o movimento
dos últimos dias e o projeta para frente, e erra mais quanto mais longe olha (até 64 % a mais). O sazonal da semana
erra quase o triplo no dia seguinte: a segunda-feira mexe nas entradas, mas não o bastante para o nível do backlog
repetir a semana. A suavização simples só empata quando quase não suaviza (α 0,8, perto do ingênuo), e suavizar
mais troca o erro de curto prazo pelo de longo. Escolher o ingênuo é escolher o mais simples entre os melhores.

O que a previsão entrega ao painel é a **faixa**: daqui a 10 dias úteis, o backlog total deve estar a ~37
protocolos (2,2 %) do de hoje, e o de uma região a ~6.

## Alternativas consideradas

| Opção                                                     | Por que não                                                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Holt amortecido ou suavização simples                     | Medidos: empatam ou perdem para o ingênuo. Mais parâmetros sem ganho                                                                                                     |
| Modelo de fluxo (entradas − conclusões)                   | Prever o backlog pelas taxas de entrada e conclusão usaria o que o painel já tem, mas as duas taxas também andam sem tendência: o saldo previsto é zero, que é o ingênuo |
| ARIMA ou bibliotecas de séries (Prophet etc.)             | Dependência nova e ajuste por série para ~250 pontos por ano. Com o ingênuo como alvo a bater, só entra se um teste mostrar ganho                                        |
| Tabela `analytics.previsao_backlog` preenchida pelo motor | Quebraria a regra de que nenhum papel escreve em `analytics` (o `papeis.test.ts` confere). O JSON na execução mantém a regra e o histórico de cada previsão              |
| Série reconstruída pelo histórico SCD2                    | Daria o backlog de qualquer dia, mas repetiria a regra de destino em SQL. A foto da gravação é o que o motor sabia naquele dia                                           |

## Consequências

- O painel ganha a linha do backlog por região (`mv_backlog_diario`) e a previsão com a faixa de erro
  (`mv_previsao_backlog`), atualizadas no refresh da RN-10: uma falha na previsão vira pendência do painel, não
  desfaz a gravação.
- A série só existe a partir das gravações com a coluna `backlog` (migration `0013`). O demo nasce do seed, que já
  grava a coluna.
- A avaliação mede contra o gerador, não contra a Orvalia de verdade. Se o gerador ganhar tendência (crescimento da
  carteira, sazonalidade anual), `npm run avaliar:previsao` mostra se algum modelo passa a bater o ingênuo, e este ADR
  é revisto. O `avaliacao-previsao.test.ts` falha se o modelo do motor perder por mais de 3 % para outro da
  comparação.
- Mudou um modelo ou um parâmetro (`PARAMETROS_PREVISAO`)? Refaça a avaliação e atualize este ADR.
