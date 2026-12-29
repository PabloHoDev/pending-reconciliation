# Orvalia Distribuição S.A. · o negócio

> A Orvalia é uma **empresa fictícia**. Todos os nomes, números e pessoas deste repositório são gerados por
> script (`packages/synth`). Este documento é a fonte das regras de negócio: o motor, os testes e as telas
> seguem o que está aqui.

## 1. A empresa

A **Orvalia Distribuição S.A.** é uma distribuidora atacadista que opera em 13 regiões. A entrega ao cliente
final é feita por uma rede de **parceiros logísticos** (transportadoras e agregados autônomos), pagos por
**repasse** a cada protocolo de entrega.

Às vezes um repasse fica travado: o comprovante não fecha, o valor é contestado, o parceiro recebeu a mais ou
a entrega volta. Esses casos caem na **Central de Repasses Pendentes (CRP)**, uma equipe pequena que acompanha
cada **protocolo** até o fim.

| Peça                 | Na Orvalia                                                               |
| -------------------- | ------------------------------------------------------------------------ |
| Sistema de origem    | **ERP Orvalia**, que exporta todo dia o **Extrato de Repasses (EXR)**    |
| Quem a CRP acompanha | Os **parceiros da carteira**: só os protocolos desses parceiros entram   |
| Unidade de trabalho  | O **protocolo** (`protocolo`, identificador único do repasse)            |
| Onde se trabalha     | A tela **Acompanhamento**, com uma guia por região                       |
| Equipes              | **Hub regional** (um por região) e **Central** (equipe da matriz da CRP) |
| Quem consome         | O **Painel CRP**, que lê a camada consolidada                            |

### Antes e depois

Antes do sistema, a CRP trabalhava em planilhas compartilhadas: uma pasta por ano, uma aba por região, três
macros rodadas à mão todo dia e cópia manual entre arquivos. Os problemas eram retrabalho diário, erro de
transcrição e protocolo "perdido" entre um arquivo e outro.

O sistema substitui isso por um **motor de conciliação** que roda uma vez por dia útil sobre o extrato do ERP,
um **banco de dados** com uma única fonte da verdade e uma **aplicação web** onde cada equipe só edita os
campos que são dela.

### Regiões

| Código | Região           | Código | Região          |
| ------ | ---------------- | ------ | --------------- |
| R01    | Vale do Aruã     | R08    | Litoral Leste   |
| R02    | Serra Morena     | R09    | Planalto Sul    |
| R03    | Costa dos Ventos | R10    | Campos do Oeste |
| R04    | Baixada Verde    | R11    | Chapada Alta    |
| R05    | Sertão Novo      | R12    | Delta Norte     |
| R06    | Cerrado Central  | R13    | Fronteira Azul  |
| R07    | Ribeira Funda    |        |                 |

Cada região tem cidades e **filiais** (`F001…`) e um **hub regional** responsável. Uma das regiões tem só uma
filial; as outras têm várias.

## 2. O extrato (EXR)

O ERP exporta todo dia um CSV separado por `;`, com cerca de 40 mil linhas e 27 colunas, sempre completo (todos
os protocolos de todos os parceiros). As colunas que importam:

| Coluna          | Exemplo                | Uso                                                       |
| --------------- | ---------------------- | --------------------------------------------------------- |
| `PROTOCOLO`     | `RP-2026-0481273`      | Chave. Pode vir repetido no mesmo extrato                 |
| `PARCEIRO`      | `TRANSLUZ CARGAS LTDA` | Digitado de jeitos diferentes (acento, espaço, `LTDA.`)   |
| `AREA`          | `TRIAGEM_FINANCEIRA`   | Setor do ERP onde o protocolo está                        |
| `STATUS`        | `ABERTO`               | Situação no setor                                         |
| `VALOR`         | `1.234,56`             | Formato brasileiro, como texto                            |
| `DATA_DEPOSITO` | `03/02/2026`           | Define o ano e, portanto, a base e o arquivo de destino   |
| `DATA_ENTRADA`  | `05/02/2026`           | Entrada no ERP                                            |
| `DATA_EXTRATO`  | `05/02/2026`           | Dia de negócio do arquivo, conferido pela trava (seção 4) |

O resto é ruído realista: centro de custo, lote, usuário do ERP, documento, observação livre (às vezes com `;` ou
aspas, e então entre aspas no CSV). O extrato **não traz o código do parceiro**: a CRP reconhece a carteira pelo nome.
A coluna `REGIAO_ENTREGA` também não serve para o protocolo, cuja região vem sempre do cadastro (RN-01). A lista
completa, na ordem do arquivo, é `COLUNAS_EXR` em `packages/synth/src/extrato.ts`.

**Leitura do arquivo** (`packages/engine/src/csv.ts`). Um defeito de digitação ou de exportação não pode parar o dia
inteiro: só recusa o arquivo o que impede saber onde um campo termina.

- Aspas só abrem um campo no começo dele. Uma aspa no meio de um campo sem aspas (`TUBOS 5" LTDA`) é texto: a linha
  segue como veio, sem problema.
- Linha vazia fora de um campo entre aspas não é registro: é ignorada e contada na execução (`linhas_em_branco`).
- Campo entre aspas que não fecha até o fim do arquivo, ou texto logo depois de fechar as aspas, recusam o arquivo.
- Toda recusa do arquivo aponta a **linha física** (a que se vê no editor, com o cabeçalho e as linhas em branco).

**Áreas:** `TRIAGEM_FINANCEIRA`, `APOIO_RELACIONAMENTO`, `RELACIONAMENTO_PARCEIRO`, `AUDITORIA`,
`CONFERENCIA_PAGAMENTOS`, `CONTAS_A_PAGAR`, `CONFERENCIA_FISCAL`.
**Status:** `ABERTO`, `RECUSADO`, `ENCERRADO`, `CONTESTADO`.

## 3. Regras de negócio

Cada regra tem um identificador (`RN-xx`) usado nos testes, no funil e nos avisos.

### RN-01 · Protocolo novo

Um protocolo entra no acompanhamento se passar, em ordem, por todos os filtros. O funil registra o motivo de
cada descarte:

1. `PARCEIRO` está na carteira, entre os parceiros ativos (o que saiu da carteira não gera protocolo novo, RN-13).
   O texto é normalizado (caixa, acento, espaços). Uma grafia que a gestão reconheceu como do parceiro (alias, RN-13)
   bate como o nome dele. Um nome parecido mas diferente vira **aviso**, não entra (ver RN-11).
2. `AREA` ∈ {`TRIAGEM_FINANCEIRA`, `APOIO_RELACIONAMENTO`, `RELACIONAMENTO_PARCEIRO`}.
3. `STATUS` ∈ {`ABERTO`, `RECUSADO`}.
4. O ano de `DATA_DEPOSITO` tem uma base que recebe novos. Ano anterior = backlog (não entra). Ano futuro sem
   base = aviso. Data ilegível não entra (o motivo é a própria data).
5. O protocolo não está em **nenhum** destino (acompanhamento, arquivo ou devoluções).
6. Repetido no extrato: entra uma vez.
7. `VALOR` legível, positivo e de até 999.999.999.999,99: sem ele o protocolo não pode nascer, então a linha fica
   de fora com o problema anotado. Um valor maior que isso é problema só da linha, nunca para a execução.

Uma linha recebe o **primeiro** motivo que a barra, nessa ordem. Sem `PROTOCOLO` válido não dá para conferir os
destinos (item 5), então a linha para ali, com o motivo `protocolo_invalido`.

**Como nasce a linha:** os campos do extrato entram como vieram. `regiao`, `cidade_hub`, `analista_hub` e
`analista_central` vêm **sempre do cadastro do parceiro**, nunca do extrato. A praça segue a ordem: região com
uma filial só → a cidade → a filial → "E OUTRAS". Ou seja, numa região com uma filial só, a praça é a cidade dela; nas
outras, a cidade do hub seguida de "E OUTRAS" (`Vila Aruã E OUTRAS`). `analista_central` só pode ser da equipe ativa: um nome fora da
lista faz o motor parar. O banco já recusa esse cadastro (RN-13), e a parada do motor fica como defesa para um cadastro
que tenha chegado por outro caminho. `data_inicio` = dia da entrada. Estágios, observações e `data_conclusao` começam em
branco. `fase` e `situacao` são **derivadas**, nunca digitadas.

### RN-02 · Base antiga em modo mínimo

A base de 2024-2025 **não recebe novos** e não passa pela análise de parceiro. Ela só (1) atualiza área e status
e (2) manda os concluídos para o arquivo, com a data do dia gravada só neles. A gestão também pode mandar
protocolos antigos para devoluções. A coluna `codigo_rastreio_antigo`, de um processo aposentado, fica só como
registro: fora da análise e fora do arquivo.

### RN-03 · Área e status

O extrato inteiro (qualquer parceiro) atualiza `area` e `status` em todos os destinos: se o valor do extrato não
está vazio e é diferente, troca. **Vazio nunca apaga.** Um protocolo que aparece mais de uma vez é atualizado em
todas as ocorrências, na ordem do arquivo (vale o último valor preenchido), com aviso.

### RN-04 · Fase (derivada de área + status)

| Área                                                             | Status                              | Fase               |
| ---------------------------------------------------------------- | ----------------------------------- | ------------------ |
| `AUDITORIA`                                                      | qualquer                            | Em auditoria       |
| `TRIAGEM_FINANCEIRA`                                             | `ABERTO`, `RECUSADO`                | Triagem financeira |
| `CONFERENCIA_PAGAMENTOS`, `CONTAS_A_PAGAR`, `CONFERENCIA_FISCAL` | `ABERTO`, `ENCERRADO`, `CONTESTADO` | **Concluído**      |
| `RELACIONAMENTO_PARCEIRO`, `APOIO_RELACIONAMENTO`                | `ENCERRADO`, `CONTESTADO`           | **Concluído**      |
| qualquer outra combinação                                        |                                     | Em tratativa       |

As conferências são **pós-processo**: quando o protocolo chega lá, para a CRP ele está concluído.

### RN-05 · Data de conclusão fixa

`data_conclusao` é gravada como **valor** no dia em que a fase vira Concluído. Não é calculada como "hoje", o que
mudaria todo dia. Um protocolo reaberto perde a data, com aviso. O motor roda todo dia útil, inclusive no último
da semana e do mês, porque a taxa semanal e a mensal dependem disso.

### RN-06 · Arquivo do ano

Um concluído vai, **na mesma execução**, para o arquivo do ano do depósito. A transição só é confirmada depois de
conferida no destino (ver ADR-0003). Um reaberto que já está no arquivo gera só um aviso.

**Estágios no arquivo:** `estagio_hub` = `ESTORNO AO PARCEIRO` quando a área é de relacionamento e o status é
`ENCERRADO`/`CONTESTADO`. Nos outros casos, `DOSSIÊ ENVIADO`. `estagio_central` = `FINALIZADO`, sempre.

### RN-07 · Devoluções

Um protocolo com `DEVOLVIDO` no `estagio_hub` **e** no `estagio_central` vai para devoluções, esteja aberto ou
concluído. Essa regra roda **antes** da do arquivo. Marcado em **um campo só**, ele fica onde está (às vezes o hub
marca e o caso não segue como devolução) e só entra na contagem. Um devolvido não vai para o arquivo do ano.

### RN-08 · Quebra de regra

`area` ou `status` em branco depois da atualização é **erro de processo**: a fase cairia em "Em tratativa" e
esconderia o problema. O motor aponta cada protocolo (tela Quebras de regra, avisos da execução) e **nunca
preenche sozinho**. Como vazio nunca apaga (RN-03), a quebra aparece de dois jeitos: a linha do extrato veio em
branco, e a CRP manteve o valor de antes; ou o campo já estava em branco na CRP e o extrato não o preencheu.

### RN-09 · Campos de cada equipe

Cada equipe só edita os campos que são dela: analista, estágio e observação do hub para o hub da região, e os
mesmos campos da Central para a Central. Todo o resto é do motor. A permissão é conferida **no servidor** e no
banco (ver `modelo-de-dados.md`, seção 5). A tela só esconde o que o servidor já recusaria.

### RN-10 · Consolidada e painel

Depois de gravar, o motor atualiza a camada consolidada (acompanhamento, backlog, arquivo e devoluções) que
alimenta o Painel CRP. Uma falha nessa etapa **não desfaz** o que já foi gravado: a execução termina como
"gravada com pendência no painel" e a atualização pode ser refeita sozinha, com `npm run painel`. Quando ela dá certo,
a execução volta a "gravada" e guarda a hora da atualização e a mensagem da falha.

### RN-11 · Parceiro parecido

Um nome do extrato que não bate com a carteira, mas é muito parecido com um parceiro dela, vira aviso para a gestão
da CRP revisar (RN-13). Se o nome for de um parceiro conhecido de fora da carteira, o aviso não aparece.

"Muito parecido" é medido entre os nomes já normalizados (RN-01, item 1): similaridade de Damerau-Levenshtein
(edições pelo tamanho do nome maior, com a inversão de duas letras vizinhas contando como uma edição) de pelo menos
0,94. A medida e o limiar saíram da avaliação contra o gabarito ([ADR-0005](adr/0005-matching-de-parceiro-parecido.md)).
A linha continua fora da carteira: o aviso não faz o protocolo nascer. O aviso vai para a fila da gestão, um por
nome, e some quando o nome ganha lugar no cadastro: alias do parceiro ("é dele") ou parceiro conhecido de fora
("não é"). A gravação seguinte já não avisa o nome decidido.

### RN-12 · Estágio da pendência

O trabalho das equipes no sistema é dizer **em que pé está cada pendência**. O estágio é um valor de uma lista fechada
por equipe; o que não cabe na lista vai para a observação (até 280 caracteres, ADR-0004).

| Estágio                | Hub | Central | Significado                                                               |
| ---------------------- | :-: | :-----: | ------------------------------------------------------------------------- |
| `EM ANÁLISE`           |  ✓  |    ✓    | A equipe começou a olhar a pendência                                      |
| `CONTATO COM PARCEIRO` |  ✓  |         | O hub falou com o parceiro e espera a resposta dele                       |
| `AGUARDANDO DOCUMENTO` |  ✓  |    ✓    | Falta comprovante, nota ou outro documento para seguir                    |
| `AGUARDANDO RETORNO`   |  ✓  |    ✓    | A pendência depende de outra área da Orvalia                              |
| `REENTREGA AGENDADA`   |  ✓  |         | A entrega volta a acontecer numa data combinada                           |
| `COBRANÇA AO HUB`      |     |    ✓    | A Central pediu ao hub da região uma ação que está com ele                |
| `AJUSTE NO ERP`        |     |    ✓    | Um lançamento precisa ser corrigido no ERP, e a Central pediu o ajuste    |
| `DEVOLVIDO`            |  ✓  |    ✓    | A equipe entende que o repasse volta ao parceiro (RN-07, nos dois campos) |

- **Só o `DEVOLVIDO` muda o que o motor faz** (RN-07). Os outros estágios são informação das equipes: o motor não
  os lê, e o painel conta quantas pendências estão em cada um.
- **Os estágios do arquivo são do motor.** `ESTORNO AO PARCEIRO`, `DOSSIÊ ENVIADO` (hub) e `FINALIZADO` (Central)
  só o motor grava, ao mandar o protocolo para o arquivo (RN-06). Ali ele escreve por cima do estágio da equipe, que
  continua na trilha de auditoria.
- **A equipe muda o estágio só no acompanhamento.** No arquivo o estágio é o do motor, e na devolução a pendência já
  saiu da CRP: a RN-07 só lê o acompanhamento. Fora dele, a equipe ainda anota analista e observação.
- **O estágio pode ficar vazio**, que é como o protocolo nasce.
- A observação é um campo só, que a edição seguinte substitui. A sequência de tratativas está na linha do tempo do
  protocolo, que lê a trilha de auditoria (cada edição, com antes, depois, quem e quando;
  [ADR-0011](adr/0011-observacao-e-trilha-das-tratativas.md)).

A lista é conferida no servidor, no banco (`CHECK` por coluna) e, para a aplicação, também por gatilho: o banco
recusa um estágio do motor ou uma mudança fora do acompanhamento vinda do `orv_web`, mesmo com um bug na tela.

### RN-13 · Cadastro e revisão dos avisos

O cadastro (carteira, equipe e parceiros conhecidos de fora) nasce na implantação e depois é mantido pela **gestão da
CRP**: uma pessoa da CRP que não trabalha a fila das pendências, e sim quem trabalha cada parceiro. As equipes do hub e
da Central continuam só com os campos delas (RN-09).

| Decisão                         | O que a gestão faz                                                            | O que muda no motor                                                                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Aviso de parecido: **é dele**   | Registra a grafia como alias do parceiro da carteira (`crp.parceiro_aliases`) | A grafia passa a bater com o parceiro, e as linhas dela que ainda não estão na CRP nascem na gravação seguinte (RN-01)                  |
| Aviso de parecido: **não é**    | Inclui o nome em `crp.parceiros_fora`                                         | O aviso daquele nome não aparece mais (RN-11). A linha continua fora da carteira                                                        |
| **Entrada** de parceiro         | Inclui o parceiro com região, cidade do hub e os dois analistas               | Na gravação seguinte, as linhas dele passam pelo funil como as de qualquer parceiro da carteira, inclusive as que já estavam no extrato |
| **Saída** de parceiro           | Marca o parceiro como fora da carteira (`ativo` falso); ele nunca é apagado   | Ele não gera protocolo novo. Os protocolos dele que já estão na CRP seguem sendo atualizados até concluir                               |
| **Troca de analista**           | Troca o analista do hub ou da Central do parceiro                             | Vale para os protocolos que nascerem depois. Os abertos ficam com quem está neles: reatribuir é das equipes, no campo de analista       |
| **Entrada e saída de analista** | Inclui o analista na equipe, ou o marca como inativo                          | Analista inativo não é posto em parceiro, e não fica inativo enquanto responder por um parceiro da carteira                             |

- **O cadastro de um parceiro ativo é sempre válido**: o analista do hub é do hub da região dele, o da Central é da
  Central, os dois estão ativos, e a cidade do hub é a de uma filial da região. O banco recusa o contrário, para
  qualquer papel. Assim a gestão não consegue deixar o motor parado na RN-01.
- **Um nome tem um lugar só no cadastro**: parceiro da carteira, alias de um deles ou parceiro conhecido de fora. O
  banco recusa o alias com o nome de um parceiro, e o parceiro com o nome de um alias. O alias vale enquanto o parceiro
  dele está na carteira, e não se apaga.
- **Nome, região e cidade do parceiro não mudam.** O nome normalizado é a chave do funil, e a região decide o hub. Um
  parceiro que muda de região sai da carteira e entra de novo, com o cadastro novo.
- **Toda mudança vai para a trilha** (`audit.alteracoes_cadastro`), com a linha antes e depois, quem fez e quando.
  Quem grava a trilha é o banco, na mesma transação: a mudança não entra sem ela.
- **Na demo pública**, a persona da gestão revisa os avisos, troca analistas, tira e devolve parceiros da carteira e
  ativa ou inativa analistas. Incluir parceiro ou analista com nome novo é só do operador, porque é texto livre de
  visitante gravado no cadastro. A restauração semanal desfaz tudo ([ADR-0004](adr/0004-seguranca-do-demo-publico.md)).

O papel do banco da gestão e por que a aplicação entra nele só por `SET ROLE` estão no
[ADR-0012](adr/0012-papel-da-gestao-do-cadastro.md).

## 4. Travas e operação

- **Simulação por padrão.** Toda execução calcula tudo e mostra o resultado. Gravar exige o modo de gravação, que só
  o operador (agendamento ou administrador) usa.
- O extrato precisa ser **do dia** (extrato velho desfaz atualizações) e ter **≥ 20 mil linhas** (menos que isso
  indica um extrato filtrado).
- **Idempotência:** só existe uma execução gravada por dia de negócio. Rodar de novo o mesmo extrato é recusado e não
  muda nada. Também não se grava um dia anterior ao último gravado: o extrato dele desfaria as atualizações.
- **Uma gravação por vez.** Se duas gravações começam juntas (o agendamento e o operador, por exemplo), a segunda
  espera a primeira terminar e só então confere o último dia gravado ([ADR-0008](adr/0008-uma-gravacao-por-vez.md)).
- **Edição das equipes no meio da gravação** não derruba o dia: o motor lê a CRP de novo, já com a edição, e refaz o
  cálculo, até 3 vezes. A edição da equipe fica como ela fez ([ADR-0009](adr/0009-gravacao-tolerante-a-edicoes.md)).
- **Volume fora do normal** (novos, mudanças, concluídos, devoluções) é detectado por anomalia sobre o histórico
  das execuções, e não por limite fixo: z-score robusto (mediana e MAD) do volume por dia útil contra as últimas 20
  gravações, com |z| acima de 4 marcado, a partir de 10 gravações de histórico
  ([ADR-0007](adr/0007-anomalias-de-volume.md)). Uma execução anômala é gravada **só com confirmação**: sem ela, a
  gravação é recusada (código de saída 4) e nada vai para a CRP; com ela, o dia é gravado e a execução guarda quem
  confirmou e por quê. O agendamento não para por isso: avisa o operador, e, se ninguém confirmar, o extrato do dia
  seguinte traz o movimento, como depois de qualquer dia recusado. O pico que a recusa já avaliou não recusa de novo
  o dia seguinte: ele desconta o volume marcado e é avaliado só pelo movimento novo (#248).
- Tudo o que uma execução grava acontece numa **transação**: ou entra tudo, ou nada.

## 5. Saídas

- **Execução do dia** (tela e download `.xlsx`): Novos, Atualizações, Conclusão, Para o arquivo, Para devolução,
  Quebras de regra, Por parceiro, Avisos, Descartados (com motivo), Cadastro, Resumo.
- **Histórico de execuções:** versão do motor e das regras, hash SHA-256 do extrato, contagens e tempo por etapa.
- **Auditoria:** cada alteração (protocolo, campo, antes, depois, quem: motor ou usuário).

## 6. Dados sintéticos

O mundo da Orvalia é gerado pelo `packages/synth` com semente fixa, para que toda execução seja reproduzível. O
gerador grava também o **gabarito** (o que cada regra deveria fazer), usado nos testes e na avaliação do matching.
Para cada extrato, ele diz o resultado do funil (RN-01) de cada linha, os protocolos novos, os avisos e a linha de
cada defeito, e a anomalia de volume injetada no dia. É calculado pelo parceiro verdadeiro de cada linha, que o arquivo não traz, e não importa o motor.

O agendamento diário avança o mundo um dia por vez a partir do que está gravado (`npm run synth -- --advance`), e o
dia sai igual ao de uma simulação longa com a mesma semente: os dias de defeito e de pico dependem só da semente e do
mês, e o resto da simulação volta do banco (`docs/modelo-de-dados.md`, seção 1).

| Elemento              | Como é simulado                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Volume diário         | ~40 mil linhas por extrato e poucas dezenas de protocolos novos da carteira por dia, com sazonalidade (segunda-feira e fim de mês mais altos)                                                                                                                                                                                                                                                                           |
| Valor                 | Log-normal, com mediana perto de R$ 800 e cauda longa                                                                                                                                                                                                                                                                                                                                                                   |
| Parceiros             | ~20 na carteira e ~2 mil fora dela. 5 % das linhas da carteira trazem o nome digitado de outro jeito (acento, `LTDA`/`LTDA.`, espaço duplo), e 6 da carteira têm um de fora com nome parecido (RN-11): um erro de digitação (letra trocada, a mais, a menos ou invertida). A CRP conhece um deles; os outros 5 geram aviso, para a fila do cadastro ter vários nomes (#180). Nenhum outro fica a uma edição da carteira |
| Ciclo de vida         | Cadeia de Markov de área e status por dia útil (`packages/synth/src/ciclo.ts`), do nascimento na triagem ou no relacionamento até a conferência fiscal, de onde o repasse sai do extrato depois de 20 dias úteis; ~3 % dos concluídos reabrem (RN-05)                                                                                                                                                                   |
| Backlog               | Um estoque antigo de 6 mil repasses com depósito em 2024-2025, que andam a 10 % do ritmo dos outros; 1/6 deles é da carteira. É o backlog da CRP quando o ano vira (RN-02)                                                                                                                                                                                                                                              |
| Devoluções            | ~1 % marcados nos dois estágios e outro ~1 % em um só, para exercitar a RN-07. As equipes simuladas (`npm run equipes`) marcam entre 1 e 15 dias depois do início, editando a CRP como a aplicação (`orv_web`), e anotam estágio e observação no dia a dia sem nunca escrever `DEVOLVIDO`                                                                                                                               |
| Defeitos de propósito | Por extrato, algumas linhas com protocolo repetido, data inválida, valor ilegível, área ou status em branco (RN-08) ou depósito num ano sem base; metade delas na carteira. Por mês, um dia com extrato filtrado (3 mil linhas) e outro com extrato velho (o arquivo do dia útil anterior), nunca no primeiro dia útil                                                                                                  |
| Anomalia de volume    | Por mês, um dia com pico de novos: o ERP recebe o triplo dos repasses novos. Nunca cai no primeiro dia útil nem num dia de defeito, e vai para o gabarito (seção 4, ADR-0007)                                                                                                                                                                                                                                           |
| Equipe                | 13 analistas de hub e 4 da Central, com nomes gerados                                                                                                                                                                                                                                                                                                                                                                   |

## 7. Glossário

| Termo           | Significado                                                         |
| --------------- | ------------------------------------------------------------------- |
| Protocolo       | Um repasse a um parceiro, do início à conclusão                     |
| Carteira        | Os parceiros cujos protocolos a CRP acompanha                       |
| Gestão da CRP   | Quem mantém o cadastro e revisa os avisos de parecido (RN-13)       |
| Acompanhamento  | Os protocolos abertos, com uma guia por região                      |
| Arquivo do ano  | Os concluídos, pelo ano do depósito                                 |
| Devolução       | Protocolo que volta ao parceiro; tem destino próprio                |
| Quebra de regra | Campo obrigatório em branco: apontado, nunca corrigido pelo motor   |
| Consolidada     | A visão única que alimenta o Painel CRP                             |
| Dia de negócio  | O dia do calendário fictício da Orvalia ao qual o extrato se refere |
