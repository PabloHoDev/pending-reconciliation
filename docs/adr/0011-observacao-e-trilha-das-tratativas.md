# ADR-0011 · Observação num campo só, com as tratativas na trilha de auditoria

- **Status:** aceito
- **Data:** 2026-12-20

## Contexto

As equipes registram a situação de cada pendência em três campos por equipe: analista, estágio e observação (RN-09).
O estágio passou a vir de um catálogo fechado (RN-12), mas a "novidade" da pendência continua cabendo numa
observação de até 280 caracteres (ADR-0004), que a edição seguinte substitui. Na planilha antiga, a sequência de
tratativas (contato feito, documento pedido, retorno prometido) se perdia do mesmo jeito: alguém apagava a frase
de ontem para escrever a de hoje.

Havia duas saídas (#112): manter o campo e mostrar o histórico pela trilha de auditoria, ou trocar a observação por
um registro de tratativas só de inserção (data, autor, texto), com uma linha por anotação.

## Decisão

**A observação continua um campo só, e a sequência de tratativas é a trilha de auditoria.**

- Toda edição das equipes vai para `audit.alteracoes` com o valor de antes, o de depois, quem fez e quando. A
  aplicação grava a própria trilha na Etapa 6 (#126), por um gatilho do banco que recusa a edição sem quem a fez
  (migration `0019`), e a auditoria só recebe insert (migration `0005`).
- A tela do protocolo (`/protocolos/[id]`, #130) mostra a linha do tempo com cada estágio e cada observação, em ordem.
  Para quem lê, o resultado é o mesmo de um registro de tratativas.
- O acompanhamento mostra só a observação atual, que é o que a equipe precisa para trabalhar a fila.

## Alternativas consideradas

| Opção                                     | Por que não                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabela de tratativas só de inserção       | Repete o que a trilha já guarda (texto, autor, data), com uma segunda fonte de verdade para a mesma anotação. Mais uma tabela, mais permissões, mais limpeza no demo |
| Observação que acumula texto (concatenar) | Cresce sem limite, fura os 280 caracteres do ADR-0004 e mistura a autoria de várias pessoas num campo só                                                             |
| Observação mais longa                     | Não resolve a perda da anterior e aumenta o que um visitante consegue escrever no demo público                                                                       |

## Consequências

- A tela do protocolo (#130) mostra a linha do tempo das fases (SCD2) e, ao lado, `audit.alteracoes` do protocolo, da
  mais recente para a mais antiga: os estágios e as observações das equipes e os campos que o motor mudou, cada um com
  quem fez. A auditoria (`/auditoria`) filtra a mesma trilha por campo e por origem, para ver só as tratativas.
- Com a observação sobrescrita, o acompanhamento não precisa paginar anotações: uma linha por protocolo.
- Se as equipes precisarem anotar sem mudar o estágio várias vezes ao dia, ou de anexar arquivo, este ADR é revisto,
  e o registro de tratativas passa a fazer sentido.
