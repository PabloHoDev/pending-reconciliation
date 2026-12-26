# ADR-0015 · O último extrato entregue fica no banco, na caixa de saída do ERP

- **Status:** aceito
- **Data:** 2026-12-26

## Contexto

O dia do demo no ar anda por workflows do GitHub Actions (#139): o gerador avança o ERP um dia útil
(`npm run synth -- --advance`), e o motor grava o extrato desse dia na CRP. O extrato é um arquivo CSV de ~10 MB, e
até aqui ele só existia em `data/raw/synth/extratos/`, no disco de quem rodou o gerador. No ar, isso não basta:

- o disco de uma rodada do workflow some com ela;
- a tela do operador avança e grava em disparos separados (ADR-0014, #133), e o `gravar` precisa do arquivo que o
  `avancar` escreveu;
- no dia de extrato velho, o avanço repete o extrato do dia anterior, escrito por outra rodada;
- o seed do demo na Neon (#159) roda em memória e não deixa arquivo nenhum para o primeiro avanço no ar.

## Decisão

1. O ERP ganha uma caixa de saída: `erp.extrato_entregue`, com **uma linha só**, o último extrato entregue (dia,
   nome do arquivo e o CSV inteiro). É do `orv_synth`, como o resto de `erp.*` (migration `0029`).
2. O avanço relê dali o extrato anterior no dia de extrato velho e troca a linha pelo extrato do dia, na mesma
   transação em que grava o ERP. A pasta `data/raw/synth/` continua recebendo os arquivos, para quem roda na
   máquina, mas o avanço não depende mais dela.
3. A simulação contínua (`npm run synth`) e o seed deixam o último extrato do período na caixa, pelo `gravarErp`.
4. `npm run synth -- --exportar` escreve o extrato da caixa em `pasta/extratos/` e imprime o caminho. Uma rodada que
   não foi a do avanço entrega assim o arquivo ao motor.
5. O motor continua sem ler `erp.*`: ele recebe um CSV, como numa integração real. Quem lê a caixa é o gerador, como
   `orv_synth`.

## Alternativas consideradas

| Alternativa                                                         | Por que não                                                                                                                                                           |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artefato do GitHub Actions entre as rodadas                         | O `gravar` teria de achar a rodada do `avancar` e baixar o artefato com um token de leitura de Actions. A restauração semanal (#140) volta o banco, e o artefato não. |
| Cache do Actions com a chave do dia                                 | O cache pode ser despejado a qualquer hora e não é feito para estado: um dia de extrato velho sem cache pararia o calendário.                                         |
| O motor ler o extrato de `raw.extratos`, onde ele já guarda o texto | `raw` é do motor e só tem o que foi gravado; o extrato velho é do ERP, e o gerador não alcança `raw`. Misturaria os dois lados que o gabarito separa.                 |
| Refazer o extrato anterior pela semente                             | O ERP é retomado do banco no dia atual; o estado do dia anterior já não existe para refazê-lo.                                                                        |

## Consequências

- O workflow diário e os disparos da tela do operador não dependem de disco nem de artefato: o estado do mundo inteiro
  está no banco, e a restauração semanal leva a caixa junto.
- A caixa ocupa um extrato só, comprimido pelo TOAST do Postgres: 3,9 MB no seed de 60 dias da semente 42, que
  passou a 255,4 MB depois do `VACUUM FULL` (50 % de 0,5 GB) e a 343,0 MB antes dele (`modelo-de-dados.md`).
- O `avanco.test.ts` mostra o extrato velho saindo do banco com o arquivo anterior fora da pasta, a recusa quando
  falta o extrato na caixa e o `--exportar` devolvendo o mesmo arquivo que o avanço escreveu.
