# ADR-0009 · Gravação tolerante às edições das equipes: repetir a tentativa num savepoint

- **Status:** aceito
- **Data:** 2026-12-20

## Contexto

O motor lê a CRP no começo da gravação, calcula o dia e aplica cada mudança só sobre a `versao` que leu (controle
otimista; a `versao` sobe por gatilho em todo `UPDATE` de `crp.protocolos`). Se uma equipe edita um protocolo entre
a leitura e a escrita, o `UPDATE` do motor não acha a versão e a execução inteira para com `ConflitoDeVersao`, sem
gravar nada (#81). No ar, o agendamento diário (#10) roda com visitantes editando o demo: um clique na hora errada
derrubaria o dia.

O conflito não é um detalhe a ignorar. As decisões do motor dependem de campos das equipes: a RN-07 manda para
devolução só com `DEVOLVIDO` nos dois estágios, e a RN-06 reescreve os estágios de quem vai para o arquivo. Uma
mudança calculada sobre a leitura velha pode estar errada.

## Decisão

1. Cada tentativa da gravação roda num **savepoint** dentro da transação da execução. Um `ConflitoDeVersao` desfaz
   só a tentativa, e a seguinte **lê a CRP de novo**: em READ COMMITTED, a releitura já vê a edição que a equipe
   confirmou, e o dia é recalculado sobre ela.
2. No máximo **3 tentativas** (`MAXIMO_DE_TENTATIVAS`). Depois da terceira, a execução termina com erro (código 1)
   e nada é gravado; a mensagem diz quantas tentativas foram feitas. Qualquer outro erro desfaz tudo na hora, como
   antes.
3. A trava da gravação (ADR-0008) fica com a transação **de fora** e é pega uma vez: nenhuma outra gravação entra
   entre uma tentativa e outra.
4. `audit.execucoes.tentativas` (padrão 1, `check >= 1`, migration `0012`) registra quantas vezes o dia foi
   calculado, também nas execuções com erro. O resultado da execução traz o mesmo número, e o `npm run engine`
   avisa quando passou de uma.
5. A edição da equipe não se perde: ela já foi confirmada quando o motor percebe o conflito, e a tentativa seguinte
   grava por cima dela só os campos do motor.

## Alternativas consideradas

| Opção                                                          | Por que não                                                                                                                                                                                                                            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SELECT … FOR UPDATE` nos protocolos lidos                     | O motor lê a CRP inteira: todas as edições das equipes ficariam presas durante a execução, e a tela da aplicação travaria. A edição que esperou ainda falharia depois, no controle otimista da aplicação, nas linhas que o motor mudou |
| Repetir a execução inteira, cada tentativa numa transação nova | Entre uma tentativa e outra a trava do ADR-0008 se solta, e outra gravação pode entrar no meio. Também registra uma execução por tentativa, ou exige limpar o que a anterior deixou                                                    |
| Recalcular só o protocolo em conflito                          | O dia não é a soma de protocolos independentes: contagens, anomalia de volume, conferência do ADR-0003 e avisos são do dia inteiro. Refazer tudo é mais simples e é exatamente o que a idempotência já garante                         |
| Ignorar o conflito e gravar por cima                           | Perderia a edição da equipe nos campos que o motor também escreve (estágios do arquivo) e gravaria decisões tomadas sobre uma leitura velha (RN-07)                                                                                    |

## Consequências

- O PGlite tem uma conexão só, então a edição "de outra conexão" não acontece de verdade nos testes. O
  `tentativas.test.ts` a simula pelo gancho de teste `aoLerCrp` (como o `minimoDeLinhas`), dentro da transação do
  motor, nos dois momentos em que o READ COMMITTED a mostraria: depois da leitura (a edição confirmada no meio da
  tentativa, que faz o `UPDATE` do motor falhar) e antes da leitura da tentativa seguinte (a mesma edição, já
  confirmada). O teste confere que a gravação termina na segunda tentativa, com a observação da equipe e a mudança
  do motor no mesmo protocolo, e que três conflitos seguidos terminam em erro sem gravar nada.
- Uma tentativa a mais custa o tempo de uma gravação (~6 s no PGlite, ADR-0006). Conflito exige uma edição
  exatamente sobre um protocolo que o motor muda no dia, então três seguidos indicam algo fora do normal, como um
  processo editando em laço.
- O hash do `gravacao.test.ts` mudou só pela coluna nova: sem `tentativas` no hash, o valor antigo bate.
