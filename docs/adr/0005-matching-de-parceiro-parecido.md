# ADR-0005 · Aviso de parceiro parecido por Damerau-Levenshtein normalizada, limiar 0,94

- **Status:** aceito
- **Data:** 2026-12-13, avaliação refeita em 2026-12-26 (#180: seis parecidos por mundo)

## Contexto

A CRP reconhece a carteira pelo nome que vem no extrato, porque o arquivo não traz o código do parceiro (RN-01,
item 1). A normalização (`normalizarNome`: caixa, acento, pontuação e espaços) resolve o mesmo parceiro digitado de
outro jeito, como `LTDA.` no lugar de `LTDA` ou um espaço duplo. Ela não resolve o **parceiro parecido**: um nome
de fora da carteira a um erro de digitação de um nome dela, que deve virar aviso para revisão do cadastro, nunca
protocolo (RN-11). Para isso é preciso uma medida de similaridade e um limiar.

A régua é o gerador sintético. Em cada mundo, ele planta seis parceiros de fora a um erro de digitação de seis da
carteira: letra trocada, a mais, a menos ou invertida. A CRP conhece um deles, e os outros cinco geram aviso (#180). Nenhum outro parceiro de fora fica a uma edição da carteira
(#62). Antes dessa correção, o gerador criava ~3 parecidos por acaso por mundo, que o gabarito não conhecia, e
nenhuma medida passava de 0,4 de precisão: o motor seria punido por acertar.

## Decisão

1. **Medida:** similaridade de Damerau-Levenshtein (versão OSA) entre os nomes normalizados: 1 menos o número de
   edições dividido pelo tamanho do nome maior. Trocar, inserir ou tirar uma letra, ou inverter duas vizinhas, conta
   uma edição.
2. **Limiar:** 0,94. Um nome de fora com similaridade de pelo menos 0,94 com algum nome da carteira gera aviso,
   apontando o nome mais parecido. A linha continua `parceiro_fora_da_carteira`.
3. **Conhecidos:** o nome de um parceiro de fora que a CRP já conhece não gera aviso, por mais parecido que seja.
4. A medida e o limiar ficam em `packages/engine/src/parecidos.ts`. A avaliação é reproduzível com
   `npm run avaliar:matching -- --sementes 200`, e um teste em 10 sementes falha se o limiar do motor cair abaixo de
   0,9 de precisão ou de revocação.

## Avaliação

Sementes 1 a 200: 1.200 parecidos e 398.800 outros parceiros de fora. Cada parceiro de fora é um caso, com a maior
similaridade dele com a carteira.

| Medida                  | Melhor limiar | Precisão  | Revocação | F1        |
| ----------------------- | ------------- | --------- | --------- | --------- |
| **Damerau normalizada** | **0,94**      | **0,991** | **0,973** | **0,981** |
| Levenshtein normalizada | 0,94          | 0,987     | 0,721     | 0,833     |
| Jaro-Winkler            | 0,97          | 0,836     | 0,631     | 0,719     |
| Trigramas (Jaccard)     | 0,80          | 0,739     | 0,444     | 0,555     |

Curva da Damerau em torno do limiar:

| Limiar | Avisos certos | Avisos a mais | Parecidos perdidos | Precisão | Revocação | F1    |
| ------ | ------------- | ------------- | ------------------ | -------- | --------- | ----- |
| 0,92   | 1.200         | 731           | 0                  | 0,621    | 1,000     | 0,767 |
| 0,93   | 1.200         | 499           | 0                  | 0,706    | 1,000     | 0,828 |
| 0,94   | 1.167         | 11            | 33                 | 0,991    | 0,973     | 0,981 |
| 0,95   | 908           | 0             | 292                | 1,000    | 0,757     | 0,861 |
| 0,96   | 349           | 0             | 851                | 1,000    | 0,291     | 0,451 |

Na operação, isso dá ~0,06 aviso a mais por mundo de 2 mil parceiros de fora e 3 % dos parecidos sem aviso (33 de
1.200). Com seis parecidos por mundo em vez de dois, a precisão sobe só porque há mais casos positivos: os 11 avisos a
mais são os mesmos da primeira avaliação, de 400 parecidos (0,973 de precisão e 0,980 de revocação). A curva
completa, de 0,80 a 0,99, sai do comando.

**Por que a transição é tão estreita.** Um parecido está a uma edição do original; os outros parceiros de fora, a
duas ou mais. Como a similaridade divide pelo tamanho do nome, uma edição num nome de 16 letras dá 0,9375, e duas
num nome de 34 letras dá 0,941. Os parecidos perdidos são todos nomes de até 16 letras, como `ZALS CARGAS ME`
(de `ZALIS CARGAS ME`, 0,933). Os 11 avisos a mais são todos do segmento mais comprido, com duas edições na raiz,
como `FLOGRALIS SERVICOS LOGISTICOS LTDA` contra `FLOGRARIO SERVICOS LOGISTICOS LTDA` (0,941).

**Por que Damerau e não Levenshtein.** Letras invertidas são um dos quatro erros do gerador e um erro comum de
digitação. Para a Levenshtein, uma inversão são duas edições, e esses parecidos ficam abaixo do limiar: a revocação
cai para 0,721 no mesmo 0,94.

**Por que não Jaro-Winkler ou trigramas.** Todos os nomes terminam num segmento e num tipo de empresa comuns
(`FRETES LTDA`, `CARGAS ME`). O Jaro-Winkler premia o começo igual, e os trigramas, os trechos iguais: os dois veem
parceiros diferentes com o mesmo sufixo como parecidos, e um erro na raiz derruba os trigramas dela.

## Alternativas consideradas

| Opção                                                      | Por que não                                                                                                                                                            |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Número absoluto de edições (aviso com até 1)               | Acerta tudo no sintético porque é a própria definição do gerador: a avaliação viraria circular. Num nome real curto, uma edição já pode ser outra empresa              |
| Comparar só a raiz (primeira palavra), sem segmento e tipo | Também acompanha o gerador, que só erra a primeira palavra. Na vida real o erro pode estar no segmento (`FRETE`/`FRETES`), e a raiz de pessoa física tem duas palavras |
| Limiar diferente por tamanho de nome                       | Corrigiria os 8 perdidos e os 11 a mais, mas ajustado a um gerador sintético. Fica para quando houver avisos revisados de verdade                                      |
| Biblioteca de fuzzy matching                               | O que precisa ser medido são quatro funções curtas e testadas; uma dependência a mais não muda o resultado                                                             |

## Consequências

- O aviso é barato: o motor compara cada nome **distinto** do extrato com a carteira uma vez só, então ~40 mil
  linhas custam ~2 mil comparações com ~20 nomes.
- O limiar é uma escolha sobre dados sintéticos. A tela de Cadastro (#132) passou a registrar a revisão dos avisos:
  "é dele" em `crp.parceiro_aliases`, "não é" em `crp.parceiros_fora`, as duas com quem decidiu e quando em
  `audit.alteracoes_cadastro`. No demo, quem revisa são os visitantes, e a restauração semanal apaga as decisões; numa
  operação real, esses avisos revisados viram a régua, e esta avaliação deve ser refeita com eles.
- Mudar a medida, o limiar ou os erros do gerador exige refazer a avaliação e atualizar este ADR. O `CLAUDE.md`
  registra o comando.
- A execução lê os parceiros de fora conhecidos de `crp.parceiros_fora`, que a implantação preenche, e grava os
  avisos em `audit.avisos`, com o nome como veio, o da carteira e a similaridade, para a revisão do cadastro.
