# ADR-0006 · Carga em massa do extrato por um parâmetro JSON, sem `COPY`

- **Status:** aceito
- **Data:** 2026-12-14

## Contexto

Cada execução do motor grava o extrato inteiro duas vezes, em `raw.extrato_linhas` (o texto como veio) e em
`staging.extrato` (tipado), e o resultado do funil de cada linha em `audit.funil_linhas`: ~41 mil linhas em cada
tabela. A gravação usava o `INSERT … VALUES` do Drizzle em lotes de 4 mil linhas. No PGlite local, a gravação do
primeiro dia da semente 42 levava ~13 s, e quase 80 % disso eram essas três cargas (#61). No ar (Neon, cron diário,
Etapa 7), esse tempo vira custo e risco de estourar o limite de uma função serverless (ADR-0004).

Com o `INSERT … VALUES`, cada lote vira um comando com dezenas de milhares de parâmetros. Montar o texto, enviar e
conferir esses parâmetros custava mais que gravar.

## Decisão

As tabelas grandes da execução (`raw.extrato_linhas`, `staging.extrato`, `staging.problemas` e
`audit.funil_linhas`) são gravadas por `inserirEmMassa` (`packages/engine/src/execucao.ts`): o lote vai como **um**
parâmetro JSON, e o próprio banco o desmonta em linhas.

```sql
insert into raw.extrato_linhas (extrato_id, linha, campos)
select extrato_id, linha, campos
from jsonb_to_recordset($1::jsonb) as x(extrato_id uuid, linha integer, campos text[])
```

Tabela, colunas e tipos vêm do código do motor; só os valores passam pelo parâmetro. Os lotes têm 20 mil linhas,
para limitar a memória.

## Medida

`npm run medir:execucao -- --repeticoes 7`: a gravação do primeiro dia da semente 42 (41.128 linhas), cada repetição
num PGlite novo em disco, com a CRP recém-implantada. Mediana de 7 repetições, as duas versões na mesma máquina e
na mesma hora:

| Etapa      |      Antes |    Depois |
| ---------- | ---------: | --------: |
| `raw`      |      3,6 s |     1,8 s |
| `staging`  |      4,6 s |     1,6 s |
| `gravacao` |      2,2 s |     0,9 s |
| **Total**  | **12,9 s** | **5,7 s** |

As outras etapas não mudaram (leitura ~0,2 s, contrato ~0,6 s, CRP ~0,5 s). O tamanho do lote, de 5 mil a 50 mil
linhas, não muda o resultado além do ruído da máquina.

**Equivalência:** o `gravacao.test.ts` guarda o hash do conteúdo de todas as tabelas de `crp`, `audit`, `raw` e
`staging` depois de gravar 3 dias, sem identificadores gerados, carimbos de tempo e os tempos por etapa. O hash é o
mesmo antes e depois da mudança.

## Alternativas consideradas

| Opção                                        | Por que não                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `COPY … FROM STDIN`                          | O mais rápido no Postgres, mas cada driver o expõe de um jeito (o PGlite lê de um `Blob`); no ar o driver muda         |
| `unnest` de um array por coluna              | Não testado: o `raw` guarda um `text[]` por linha, e `unnest` de um array de arrays achata tudo num nível só           |
| Literal de array do Postgres no `raw`        | Testado: `{"a","b"}` em vez do array JSON não mudou o tempo do `raw` (3,3 s contra 2,8 s do JSON, em rodadas seguidas) |
| Gravar em `staging` só as linhas da carteira | Mudaria o modelo: o `staging` guarda o extrato inteiro tipado, com os problemas de qualidade de cada linha (RN-08)     |

## Consequências

- A gravação do dia cai para menos da metade no PGlite. O que sobra no `raw` é gravar ~10 MB de texto, e não muda
  com o formato do parâmetro.
- Os nomes de colunas e de tipos ficam escritos à mão em `inserirEmMassa`. Uma coluna nova nessas tabelas precisa
  entrar ali também; o hash do `gravacao.test.ts` e os testes da execução apontam o esquecimento.
- As tabelas menores (CRP, histórico, alterações, avisos) continuam no `INSERT` do Drizzle, que é mais legível e não
  pesa no tempo.
- Mudou a carga? Rode `npm run medir:execucao` antes e depois, na mesma máquina, e confira o hash.
