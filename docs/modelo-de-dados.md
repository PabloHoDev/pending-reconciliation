# Modelo de dados

Postgres em todos os ambientes (ADR-0002). O banco é dividido em **schemas por camada**, no caminho que o dado
percorre, do sistema de origem ao painel:

```mermaid
flowchart LR
  subgraph origem[Origem simulada]
    ERP[(erp)]
  end
  subgraph lote[Motor diário]
    RAW[(raw)] --> STG[(staging)] --> CRP[(crp)]
  end
  ERP -- "exporta o EXR (CSV)" --> RAW
  CRP --> AN[(analytics)]
  CRP -. "cada alteração" .-> AUD[(audit)]
  WEB[Aplicação web] -- "lê" --> AN
  WEB -- "edita só os campos da equipe" --> CRP
```

| Schema      | Papel                                                                                 | Quem escreve                                        |
| ----------- | ------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `erp`       | O "ERP Orvalia": estado de todos os repasses e calendário fictício                    | `synth`                                             |
| `raw`       | O extrato do dia **como veio**: tudo texto, com o hash do arquivo                     | motor (carga)                                       |
| `staging`   | O extrato tipado e normalizado, com os problemas de qualidade por linha               | motor                                               |
| `crp`       | O domínio da CRP: cadastro, protocolos e histórico                                    | motor e aplicação (campos das equipes)              |
| `audit`     | Execuções, funil, avisos e alterações                                                 | motor e aplicação                                   |
| `analytics` | Consolidada e métricas para o painel                                                  | motor (refresh após gravar)                         |
| `demo`      | Só do demo público: limite de taxa por IP e cache das simulações (ADR-0004, ADR-0013) | aplicação (conta), simulação (cache), motor (limpa) |

O documento descreve o modelo completo. Uma tabela que ainda não está no banco traz a etapa em que chega; as que não
trazem já existem nas migrations (`packages/db/drizzle`).

## 1. `erp` · a origem simulada

O ERP é a outra ponta do processo, e simulá-lo é o que faz o sistema "rodar de verdade".

| Tabela                     | Conteúdo                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `erp.calendario`           | Uma linha: a semente, o primeiro dia e o `dia_negocio_atual` do mundo                                                                                                                                                              |
| `erp.parceiros`            | Todos os ~2 mil parceiros, com o nome "oficial"                                                                                                                                                                                    |
| `erp.repasses`             | Estado atual de cada repasse no ERP: área, status, valor, datas, nome do parceiro **como digitado**, a semente do ruído do extrato e o que a simulação precisa para continuar (travado, reabertura sorteada, dias no fim do ciclo) |
| `erp.defeitos_programados` | Os dias de extrato filtrado e de extrato velho, para demonstrar as travas. Os defeitos de linha (repetido, data ilegível, campo em branco…) são sorteados na exportação de cada dia                                                |
| `erp.gabaritos`            | O gabarito de cada extrato (`jsonb`): resultado do funil, novos, avisos e a linha de cada defeito                                                                                                                                  |
| `erp.extrato_entregue`     | A caixa de saída do ERP: uma linha só, com o último extrato entregue (dia, arquivo e CSV), de onde o avanço relê o extrato velho e o `--exportar` entrega o arquivo ao motor (ADR-0015)                                            |

`npm run synth -- --start 2026-01-05 --days 60 --seed 42` gera o mundo, simula o período (cadeia de Markov de
área e status por repasse, novos repasses com sazonalidade) e **exporta o EXR** de cada dia: um CSV com `;`, valores
e datas no formato brasileiro. Os extratos e os gabaritos vão para `data/raw/synth/` (fora do Git) e o estado final do
ERP vai para o schema `erp`, gravado como `orv_synth`. O motor **só conhece o CSV**, nunca lê `erp.*` diretamente, como numa integração real:
o papel dele nem tem permissão para isso.

**Avançar um dia.** `npm run synth -- --advance` é o passo do agendamento diário (Etapa 7): lê a semente, o início e o
dia de `erp.calendario`, retoma o ERP de `erp.repasses` sem refazer o aquecimento e grava o extrato e o gabarito do
dia útil seguinte ao lado dos que já estão em `data/raw/synth/`. O resultado é **o mesmo da simulação contínua**
(`--days` com um dia a mais), byte a byte nos arquivos e linha a linha em `erp.*`
([avanco.test.ts](../packages/synth/src/avanco.test.ts)), porque tudo o que a simulação guarda entre um dia e outro
sai do banco:

- a ordem dos repasses, que decide os sorteios do dia, é a ordem de criação: dia de entrada e número do protocolo;
- o contador de protocolo de cada ano é o maior número já usado naquele ano;
- o que a CRP já conhece, para o gabarito do funil (RN-01, item 5): a carteira que entrou antes do `inicio` (a carga
  inicial) e os `novos` de `erp.gabaritos`;
- no dia de extrato velho, o extrato do dia anterior, lido de `erp.extrato_entregue`, e não da pasta: no ar, o disco
  de uma rodada do workflow não chega à seguinte (ADR-0015). Sem ele, o avanço é recusado (sai com 2) e nada muda.

O extrato do dia substitui o anterior em `erp.extrato_entregue`, na mesma transação. `npm run synth -- --exportar`
escreve esse extrato em `pasta/extratos/` e imprime o caminho: é como o motor recebe o arquivo numa rodada que não foi
a do avanço, sem ler `erp.*`.

O avanço roda numa transação como `orv_synth`, com `erp.calendario` travado (`for update`): dois avanços ao mesmo
tempo não simulam o mesmo dia.

**Equipes simuladas.** `npm run equipes -- --date AAAA-MM-DD` faz o papel das equipes no dia: edita estágio e
observação do acompanhamento como `orv_web`, que só altera os campos delas (RN-09), e marca `DEVOLVIDO` pelo destino
sorteado de cada protocolo (seção 6 do negócio). Como toda edição do `orv_web`, cada campo vai para
`audit.alteracoes`, com as equipes simuladas como autoras. O gabarito da RN-07 da gravação seguinte vai para
`data/raw/synth/equipes/EQP_AAAAMMDD.json`.

**Implantação da CRP.** `npm run implantar` é a migração das planilhas antigas: grava em `crp` as regiões, filiais,
equipe e carteira do mundo, os parceiros de fora que as planilhas já conheciam (RN-11) e os protocolos da carteira que já estavam no ERP antes do primeiro extrato (a carga
inicial). O legado é reconstruído pela semente e pelo início de `erp.calendario`, sem ler arquivo, e fica datado no
dia útil anterior ao primeiro extrato. Os concluídos vão para o arquivo do ano (RN-06), com a conclusão nesse dia,
porque as planilhas antigas não guardavam a data; os outros vão para o acompanhamento. A base sai do ano do depósito
(RN-02), e região, praça e analistas vêm do cadastro (RN-01). Cada protocolo ganha o primeiro período do histórico
(`crp.protocolos_historico`), aberto no dia da implantação e sem execução. Grava como `orv_engine`: sem `DELETE`, ela só roda
num `crp` vazio e recusa o resto.

## 2. `raw` e `staging` · o extrato do dia

| Tabela               | Chave                             | Conteúdo                                                                                                                                                     |
| -------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `raw.extratos`       | `extrato_id`                      | `execucao_id` (um por execução), `dia_negocio`, nome do arquivo, `sha256`, `cabecalho`, `linhas`, `carregado_em`                                             |
| `raw.extrato_linhas` | (`extrato_id`, `linha`)           | Os campos como **texto** (`text[]`, na ordem do cabeçalho), sem nenhuma conversão. `linha` conta registros de dados, sem o cabeçalho nem as linhas em branco |
| `staging.extrato`    | (`extrato_id`, `linha`)           | Colunas tipadas (`numeric(14,2)`, `date`, enums) e `parceiro_normalizado`, o nome que o funil compara com a carteira (RN-01, RN-11)                          |
| `staging.problemas`  | (`extrato_id`, `linha`, `codigo`) | Problemas de qualidade (enum `staging.problema`): data inválida, valor ilegível ou fora da faixa, área/status em branco, repetido                            |

Os contratos de esquema (Zod, em `packages/engine/src/contrato.ts`) validam cada linha de `raw` para `staging`. Uma
linha com problema **não some**: ela segue com o problema anotado e o campo ruim nulo, e o funil decide o que fazer.
Os códigos são `protocolo_invalido`, `parceiro_em_branco`, `area_em_branco`, `area_desconhecida`, `status_em_branco`,
`status_desconhecido`, `valor_ilegivel`, `valor_nao_positivo`, `valor_fora_da_faixa` (acima de 999.999.999.999,99, o
que cabe em `numeric(14,2)`), `data_deposito_invalida`, `data_entrada_invalida` e
`repetido` (da segunda ocorrência em diante). Já um arquivo que não dá para ler (cabeçalho sem coluna obrigatória,
linha com número errado de campos, mais de um `DATA_EXTRATO`) para a execução antes do funil.

O funil (`packages/engine/src/funil.ts`) dá a cada linha tipada um resultado, o primeiro filtro da RN-01 que a
barra: `parceiro_fora_da_carteira`, `area_fora_do_funil`, `status_fora_do_funil`, `data_deposito_invalida`,
`backlog`, `ano_sem_base`, `protocolo_invalido`, `ja_acompanhado`, `repetido`, `valor_ilegivel` ou `novo`. São esses
os motivos de `audit.funil` e `audit.funil_linhas`. Um campo que o contrato não leu barra a linha no filtro dele
(área em branco não está no funil; valor ilegível, não positivo ou fora da faixa não deixa o protocolo nascer), e o problema
exato continua em `staging.problemas`.

**A execução em simulação** (`npm run engine`, `packages/engine/src/execucao.ts`) registra a execução em
`audit.execucoes` e, numa transação como `orv_engine`: carrega o CSV em `raw`, aplica o contrato e as travas da
seção 4 do negócio (o `DATA_EXTRATO` tem que ser o dia da execução e o extrato precisa de 20 mil linhas ou mais),
grava `staging` e roda o funil contra a carteira, os parceiros de fora conhecidos e os protocolos da CRP, gravando
`audit.funil`, `audit.funil_linhas` e os avisos em `audit.avisos`. Depois, calcula o que o dia faria com os
protocolos da CRP (`packages/engine/src/estados.ts`): área e status (RN-03), conclusões e reabertos (RN-05),
devoluções (RN-07), arquivo (RN-06) e quebras de regra (RN-08). As contagens vão para `audit.execucoes.contagens`
(`estados_*`; `linhas_em_branco` quando o arquivo trouxe linha vazia, que não entra no `raw`), os avisos de reaberto e de repetido para `audit.avisos` e as quebras para `audit.quebras_regra`;
gravar as mudanças na CRP é do modo de gravação, descrito abaixo. Uma recusa também é gravada, com o motivo e o `raw` para conferência; um erro desfaz tudo e
fica registrado na execução. No fim, a limpeza deixa em `raw`, `staging` e `audit.funil_linhas` só os 7 dias de
negócio mais recentes que têm dados e, em cada dia, só o detalhe da execução atual e o da gravação concluída: simular
de novo um dia troca o detalhe da simulação anterior em vez de somar outro extrato (#99). A simulação não mexe na CRP: rodar dias seguidos repete como novos os
protocolos que ainda não foram gravados. As tabelas grandes da execução (`raw.extrato_linhas`, `staging.extrato`,
`staging.problemas` e `audit.funil_linhas`) recebem o lote num parâmetro JSON só, desmontado pelo banco
(ADR-0006).

**A execução em gravação** (`npm run engine -- --mode gravacao`) faz tudo isso e, na mesma transação, grava o dia na
CRP. Os protocolos novos nascem pelo cadastro do parceiro (RN-01): região, praça e analistas vêm dele, e
`data_inicio` é a `DATA_ENTRADA` da linha, ou o dia de negócio quando ela é ilegível, como na implantação. Cada
mudança de estado ou destino só é aplicada sobre a `versao` que a execução leu; se uma equipe alterou o protocolo
nesse meio-tempo, a tentativa é desfeita até o savepoint e o dia é calculado de novo sobre a CRP relida, até 3 vezes
(ADR-0009). Depois da terceira, a execução para com erro e nada é gravado. Quem muda de área, status ou destino ganha um período novo em
`crp.protocolos_historico`, e cada campo alterado vai para `audit.alteracoes`. Antes do `COMMIT`, a conferência
(ADR-0003) reconta no banco os protocolos alterados, os períodos abertos pela execução e se todo protocolo tem um
período aberto igual ao estado dele; se algo não bate, desfaz tudo. Um dia já gravado, ou anterior ao último gravado,
é recusado antes de ler o extrato. Essa leitura vem depois da trava consultiva da gravação
(`pg_advisory_xact_lock`, ADR-0008): duas gravações nunca correm juntas, e a segunda vê o `COMMIT` da primeira.

## 3. `crp` · o domínio

```mermaid
erDiagram
  REGIOES ||--o{ FILIAIS : tem
  REGIOES ||--o{ PARCEIROS_CARTEIRA : atende
  EQUIPE ||--o{ PARCEIROS_CARTEIRA : "analista hub / central"
  PARCEIROS_CARTEIRA ||--o{ PROTOCOLOS : gera
  PROTOCOLOS ||--o{ PROTOCOLOS_HISTORICO : "períodos (SCD2)"
  PROTOCOLOS ||--o{ ALTERACOES : audita

  PROTOCOLOS {
    text protocolo PK
    enum destino "acompanhamento | arquivo | devolucao"
    enum base "2026 | 2024_2025"
    text regiao FK
    text parceiro_id FK
    enum area
    enum status
    enum fase "derivada (RN-04)"
    numeric valor
    date data_deposito
    date data_inicio
    date data_conclusao "fixa (RN-05)"
    text analista_hub
    text estagio_hub
    text obs_hub
    text analista_central
    text estagio_central
    text obs_central
    bigint versao "controle otimista"
  }
```

| Tabela                       | Observação                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crp.regioes`, `crp.filiais` | R01…R13 e F001…, com cidade e hub                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `crp.parceiros_carteira`     | ~20 parceiros acompanhados, com região, cidade, hub, analistas responsáveis e `ativo` (o que saiu da carteira fica, com `ativo` falso, RN-13)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `crp.parceiros_fora`         | Parceiros conhecidos de fora da carteira, com `nome_normalizado` único, para calar o aviso de nome parecido (RN-11). A implantação traz os que as planilhas já conheciam                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `crp.parceiro_aliases`       | Grafias reconhecidas → parceiro da carteira, com `nome_normalizado` único (migration `0023`, #132). Nasce da decisão "é dele" da gestão num aviso de parecido (RN-11, RN-13): o funil trata a grafia como o nome do parceiro, e a linha nasce com o cadastro dele, enquanto ele estiver ativo. Um gatilho recusa o alias com o nome de um parceiro da carteira ou de fora, e o contrário                                                                                                                                                                                                                                                                                                                                                                         |
| `crp.equipe`                 | Analistas do hub e da Central, com `ativo`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `crp.protocolos`             | **Um destino por protocolo** (ADR-0003). A view `crp.v_acompanhamento` (migration `0019`, `security_invoker`) traz o acompanhamento com o nome do parceiro e a idade até o dia de referência do painel; as views das consultas (migration `0022`, #131, também `security_invoker`) trazem o dia de negócio e a gravação que levaram o protocolo ao destino, do período aberto do histórico: `crp.v_arquivo` (RN-06, com o ano do depósito), `crp.v_devolucoes` (RN-07: devolvidos e os marcados `DEVOLVIDO` que seguem no acompanhamento, nos dois estágios ou em um só) e `crp.v_quebras_regra` (RN-08: uma linha por protocolo e campo apontados pelas gravações em `audit.quebras_regra`, desde a primeira, até a última e se o campo segue em branco na CRP) |
| `crp.protocolos_historico`   | SCD tipo 2 de `area`, `status`, `fase` (gerada, RN-04) e `destino`: `valido_de` (incluído), `valido_ate` (excluído, nulo no período aberto), `execucao_id` (nulo na implantação). Um período aberto por protocolo, garantido por índice único parcial. É a base do lead time por fase                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

**Restrições que carregam regra de negócio:**

- `fase` é coluna **gerada** (`GENERATED ALWAYS AS (…) STORED`) a partir de `area` + `status`: nunca é digitada
  (RN-04).
- `CHECK (destino <> 'arquivo' OR data_conclusao IS NOT NULL)`: não existe arquivado sem data de conclusão.
- `CHECK` de coerência entre `base` e o ano de `data_deposito`. Junto com a regra do motor de não criar protocolo
  na base `2024_2025`, garante que a base antiga não recebe novos (RN-02).
- `versao` com controle otimista: se o motor e um analista mexem no mesmo protocolo ao mesmo tempo, quem chegar
  depois recebe conflito, em vez de sobrescrever. Um gatilho (`protocolos_nova_versao`) sobe a `versao` e carimba
  `atualizado_em` em toda alteração; quem edita filtra por `versao = <a que leu>` e, se nenhuma linha mudou, houve
  conflito. Fica no banco porque a aplicação não tem permissão de escrever nessas colunas.
- `CHECK` de `estagio_hub` e `estagio_central` pelo catálogo de cada equipe, mais os estágios do arquivo que o motor
  grava (RN-12, migration `0015`). A lista sai de `ESTAGIOS` (`@orvalia/db`), a mesma que o servidor e o gerador
  usam. O gatilho `protocolos_estagio_da_equipe` (migration `0016`) completa a regra para a aplicação: estágio só
  muda no acompanhamento, e os do arquivo são só do motor.
- Cadastro válido (RN-13, migration `0017`), para qualquer papel: o gatilho `parceiros_carteira_cadastro` exige do
  parceiro ativo o analista do hub da região dele e o da Central, os dois ativos, e a cidade do hub numa filial da
  região; o `equipe_analista_inativo` recusa inativar quem ainda responde por um parceiro ativo. Com isso o cadastro
  não leva o motor a parar na RN-01.

## 4. `audit` · rastreabilidade

| Tabela                      | Conteúdo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit.execucoes`           | `id` (o `execucao_id` das outras tabelas), `dia_negocio`, `modo` (`simulacao` / `gravacao`), início, fim, situação, código de saída, `extrato_sha256` (fica depois da limpeza de `raw.extratos`), linhas do extrato, versões do motor e das regras, contagens (`jsonb`), tempo por etapa (`jsonb`), mensagem (o motivo da recusa ou a causa do erro, sem os parâmetros da consulta e com até 2 mil caracteres: `mensagemDoErro`, #101); `anomalia` (`jsonb`, ADR-0007: cada volume vigiado contra as gravações anteriores, com o score; nula nas recusadas); `tentativas` (quantas vezes a gravação calculou o dia, ADR-0009; 1 na simulação); `backlog` (`jsonb`, ADR-0010: os protocolos no acompanhamento por região ao fim da gravação e a previsão dos próximos dias úteis com o erro medido; só nas gravações); `painel_atualizado_em` (RN-10: quando terminou o refresh do painel que já inclui a gravação; nula numa gravação concluída, o painel está atrasado); `anomalia_confirmada_por` (seção 4, #109: quem confirmou gravar o dia com volume fora do normal, e por quê; um `CHECK` só a aceita, não vazia, numa gravação concluída de dia anômalo) |
| `audit.funil`               | Por execução e resultado do funil (enum `audit.resultado_funil`): quantas linhas terminaram em cada um (RN-01)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `audit.funil_linhas`        | O resultado **de cada linha**, inclusive `novo`, só dos últimos 7 dias de negócio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `audit.avisos`              | Um aviso por linha do extrato e tipo (enum `audit.tipo_aviso`): `parceiro_parecido` (RN-11, com o nome como veio, o da carteira e a similaridade em `detalhe`) e `ano_sem_base` (RN-01, item 4), `reaberto` (RN-05, com o destino e a data que tinha) e `repetido` (RN-03, na primeira linha, com todas em `detalhe`). Fica para sempre                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `audit.quebras_regra`       | Protocolos com campo obrigatório em branco (RN-08), por execução: campo, origem (`extrato`, com a linha, ou `crp`). Fica para sempre                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `audit.alteracoes_cadastro` | Cada inclusão e alteração da gestão no cadastro (RN-13): quem (`orv.usuario`), tabela, `id` da linha, operação (`inclusao` / `alteracao`), a linha antes e depois em `jsonb`, quando. Gravada por gatilho na mesma transação, que recusa a mudança sem quem a fez. A implantação não passa por aqui                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `audit.alteracoes`          | `origem` (`motor` / `usuario`), `execucao_id` ou usuário (o banco exige o certo para cada origem), protocolo, campo, antes, depois (sempre diferentes), quando. O motor grava as suas no modo de gravação. As das equipes entram pelo gatilho `crp.registrar_alteracao_da_equipe` (migration `0019`): cada campo que o `orv_web` altera vira uma linha, com quem fez em `orv.usuario` ("persona X, IP com hash Y", ou as equipes simuladas do gerador), e a edição sem quem a fez é recusada. Um `CHECK` prende a origem `usuario` às seis colunas das equipes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**Idempotência:** índice único parcial em `audit.execucoes (dia_negocio) WHERE modo = 'gravacao' AND situacao IN
('gravada', 'gravada_com_pendencia_painel')`. Uma segunda gravação do mesmo dia é recusada pelo banco, não só pelo
código, mesmo quando a primeira terminou com pendência no painel (RN-10).

## 5. Papéis e permissões (menor privilégio)

| Papel do banco  | Pode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orv_synth`     | Escrever em `erp.*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `orv_engine`    | Escrever em `raw`, `staging`, `crp`, `audit`; dar refresh em `analytics`; apagar as janelas antigas de `demo.limites`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `orv_web`       | Ler `crp`, `audit`, `analytics`. **`UPDATE` só nas colunas** `analista_*`, `estagio_*`, `obs_*` de `crp.protocolos` (`GRANT UPDATE (col, …)`). O estágio vem do catálogo de cada equipe (`CHECK`, RN-12), e um gatilho recusa ao `orv_web`, e aos logins membros dele, o estágio do arquivo e a mudança de estágio fora do acompanhamento (migration `0016`). Insere em `audit.alteracoes` só pelo gatilho da trilha das equipes, e só nas colunas de uma alteração de usuário (sem `execucao_id`; migration `0019`). Lê `crp.v_acompanhamento`. Em `demo.limites`, lê, insere e altera só a `contagem` |
| `orv_simulacao` | A simulação que o visitante roda pela aplicação (#129, [ADR-0013](adr/0013-simulacao-pela-aplicacao.md)). Lê `crp.protocolos`, `crp.parceiros_carteira`, `crp.parceiros_fora` e `crp.parceiro_aliases`, sem escrever na CRP. Em `raw` e `staging`, lê, insere e apaga a janela. Em `audit`, lê tudo, insere e altera só `audit.execucoes`, insere no funil, nos avisos e nas quebras, e apaga só `audit.funil_linhas`. Em `demo`, lê e insere em `demo.simulacoes` e apaga as janelas velhas de `demo.limites`                                                                                          |
| `orv_cadastro`  | A gestão da CRP (RN-13, [ADR-0012](adr/0012-papel-da-gestao-do-cadastro.md)). Lê `crp.regioes`, `crp.filiais`, `crp.equipe`, `crp.parceiros_carteira`, `crp.parceiros_fora` e `crp.parceiro_aliases`, e nada mais. **`INSERT` por coluna** nas quatro do cadastro; **`UPDATE` só** em `ativo` da equipe e em `analista_hub_id`, `analista_central_id` e `ativo` do parceiro. Insere em `audit.alteracoes_cadastro` (pelo gatilho). Sem `DELETE`                                                                                                                                                         |
| `orv_operador`  | O operador (#133, [ADR-0014](adr/0014-acoes-do-operador.md)). Lê `erp.calendario` e lê, insere e apaga `erp.defeitos_programados`, e nada mais. A aplicação só aceita dia depois do atual                                                                                                                                                                                                                                                                                                                                                                                                               |
| `orv_readonly`  | Só leitura de `analytics`, para notebooks e consultas ad hoc                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

A aplicação confere no servidor **qual equipe** pode editar **qual protocolo** (hub só da própria região). O banco
garante a segunda camada: mesmo com um bug na aplicação, o papel `orv_web` não consegue alterar `area`, `status`,
`destino` nem datas (RN-09).

**Como isso está montado** (migration `0001_papeis_menor_privilegio`):

- Os sete são papéis de grupo, **sem login**. O usuário que conecta, um por aplicação e com senha fora do Git, é
  criado no deploy (Etapa 7) e só recebe a participação no grupo (`GRANT orv_web TO …`). O login da aplicação recebe
  também o `orv_cadastro`, **sem herdar** (`WITH INHERIT FALSE, SET TRUE`): só a ação da gestão, autorizada no
  servidor, entra nele com `SET LOCAL ROLE orv_cadastro` e diz quem fez em `orv.usuario` (migration `0017`). Do
  mesmo jeito recebe o `orv_simulacao`, em que só a simulação pela aplicação entra (migration `0021`, ADR-0013), e o
  `orv_operador`, em que só a ação do operador entra, depois de conferir o ID do GitHub (migration `0024`, ADR-0014).
- Quem migra no ar é o dono do banco, sem superusuário (Neon, #159). Ele cria os papéis e fica membro de cada um só
  com `ADMIN`; a migration `0028` lhe dá `SET` em cada papel, **sem herdar**, para o `SET LOCAL ROLE` do motor, do
  gerador e do seed. Os gatilhos que reconhecem a aplicação usam `pg_has_role(…, 'USAGE')`: é da aplicação quem
  escreve com os privilégios do `orv_web`, e o dono, só membro com `ADMIN`, passa direto, como o superusuário.
- Não há `ALTER DEFAULT PRIVILEGES`: **cada migration que cria tabela ou schema concede, ali mesmo**, o que cada
  papel pode fazer nela. Por isso a tabela acima mostra o destino; hoje valem as permissões sobre `crp`,
  `audit`, `raw` e `staging` (migrations `0001`, `0003`, `0004`, `0005` e `0006`), as do `orv_synth` sobre `erp` (lê, escreve e apaga)
  as de `analytics` (migrations `0007` e `0010`), as do `orv_cadastro` no cadastro (`0017`), as de `demo` (`0018`) a trilha das equipes com a view do acompanhamento (`0019`), a view do funil para o painel (`0020`) as do `orv_simulacao` com o cache das simulações (`0021`) as views das consultas da CRP, só para `orv_web` e `orv_engine` (`0022`), e os aliases do cadastro, que o motor, a aplicação e a simulação leem e a gestão inclui (`0023`):
  em `analytics`, `orv_engine`, `orv_web` e `orv_readonly` só leem, e o motor tem `MAINTAIN`
  nas views materializadas para dar o refresh sem ser dono delas (Postgres 17 ou mais novo). `orv_readonly` lê a
  consolidada sem ler a CRP: a view roda com a permissão do dono. `raw` e `staging` são só do motor: nem a aplicação lê.
- `orv_engine` tem `SELECT`, `INSERT` e `UPDATE`, sem `DELETE` nem `TRUNCATE`: protocolo não some, muda de destino.
  Em `audit`, o `UPDATE` vale só para `audit.execucoes`, que é aberta e fechada; o resto (`funil`, `funil_linhas`,
  `avisos`, `quebras_regra` e `alteracoes`) só recebe insert, e nem o motor reescreve a trilha de uma execução
  passada (migrations `0005` e `0006`). Em `crp.protocolos_historico`, o `UPDATE` serve para fechar o período.
  A limpeza dos últimos 7 dias tem `DELETE` só em `raw`, `staging` e `audit.funil_linhas`; apagar o extrato leva
  junto, em cascata, as linhas, o staging e os problemas dele.
- `packages/db/src/papeis.test.ts` roda no PGlite com `SET ROLE` e confere tudo isso, inclusive que **toda** tabela
  de `crp` e `audit` tem permissão para o motor e para a aplicação, que o motor só altera `audit.execucoes` em
  `audit`, que o `UPDATE` do `orv_web` vale exatamente para as seis colunas das equipes, e coluna a coluna o que o
  `orv_cadastro` inclui e altera. O PGlite suporta papéis, permissão por coluna e gatilhos como o Postgres, e o job
  `postgres` do CI aplica as mesmas migrations num Postgres 17 de verdade (ADR-0002).

## 6. `analytics` · o que o painel lê

O schema chega com a camada analítica (Etapa 5, #8), em SQL escrito à mão (migration `0007`), fora do
`schemaFilter` do Drizzle. As idades contam dias corridos até o **dia de referência**, o último dia de negócio
gravado (`analytics.dia_referencia`): entre uma gravação e outra, o painel mostra o mesmo número a qualquer hora.
Antes da primeira gravação, é o dia da implantação. O relógio real nunca entra, porque misturaria o calendário
fictício com a data de hoje (#102, migration `0008`).

| Objeto                            | Tipo               | Conteúdo                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analytics.dia_referencia`        | view               | O último dia de negócio gravado; antes da primeira gravação, o dia da implantação; sem CRP, nulo                                                                                                                                                                              |
| `analytics.consolidada`           | view               | A "visão única" (RN-10): todos os protocolos com destino, base, região, praça, parceiro, área, status, fase, valor, datas e `idade_dias` (até a conclusão ou o dia de referência). Sem os campos das equipes                                                                  |
| `analytics.mv_aging`              | view materializada | Acompanhamento por região e fase: protocolos, valor, idade p50 e p90 e as faixas até 30, 31 a 60, 61 a 90 e acima de 90 dias                                                                                                                                                  |
| `analytics.mv_throughput_semanal` | view materializada | Por semana gravada (segunda a domingo) e região: entradas (`data_inicio`), conclusões (`data_conclusao`), saldo e conclusões por entrada (acima de 1, o acompanhamento encolheu)                                                                                              |
| `analytics.mv_lead_time_fase`     | view materializada | Por fase, menos Concluído: passagens, média, p50 e p90 em dias. Períodos seguidos do histórico na mesma fase viram uma passagem; entram só as que começaram numa execução (a implantação não sabe o início) e terminaram                                                      |
| `analytics.mv_volume_execucoes`   | view materializada | Por gravação e métrica (novos, atualizados, concluídos, para devolução): o volume, o volume por dia útil, a mediana, o MAD, o z-score robusto, a faixa normal e a marcação de anomalia. Só abre o `audit.execucoes.anomalia` que o motor calcula (ADR-0007, migration `0010`) |
| `analytics.mv_backlog_diario`     | view materializada | Por gravação e região: os protocolos no acompanhamento ao fim do dia. Só abre o `audit.execucoes.backlog` (migration `0014`)                                                                                                                                                  |
| `analytics.mv_previsao_backlog`   | view materializada | A previsão da última gravação, por região e para o total (`TOTAL`): o dia previsto, de 1 a 10 dias úteis, o valor e o erro absoluto médio do modelo naquele horizonte (ADR-0010)                                                                                              |
| `analytics.funil_gravacoes`       | view               | O funil de cada gravação (`audit.funil` com o dia de negócio): quantas linhas do extrato terminaram em cada motivo da RN-01. View comum, porque o funil de uma execução não muda depois de gravado (migration `0020`, #127)                                                   |

O refresh roda depois da gravação, **fora** da transação da execução (RN-10), numa transação própria como
`orv_engine` e com `REFRESH MATERIALIZED VIEW CONCURRENTLY` (cada view tem um índice único), para o painel continuar
lendo a versão anterior enquanto a nova é calculada. O tempo vai para `tempos_ms.painel`. Se falhar, a gravação
fica, a execução termina como `gravada_com_pendencia_painel` (código de saída 3) e o próximo refresh recalcula tudo:
o da gravação seguinte ou o do `npm run painel`. Esse dia conta como gravado para a idempotência.

**Pendência do painel (#104, migration `0025`):** o refresh marca `audit.execucoes.painel_atualizado_em`, na mesma
transação, em toda gravação que passou a incluir. A que estava com pendência volta a `gravada`, mas o `codigo_saida` 3
e a mensagem da falha ficam, com o aviso de que foi resolvida: a situação diz como o dia está, e o código, como o
processo terminou. A coluna nula numa gravação concluída também denuncia a queda do processo entre o `COMMIT` e o
refresh, que antes não deixava rastro; a tela do painel avisa nos dois casos. Um `CHECK` só aceita a hora numa
gravação com a situação `gravada`.

**Orçamento de armazenamento (plano gratuito):** o extrato bruto ocupa a maior parte. Por isso `raw.*`,
`staging.*` e `audit.funil_linhas` ficam só com os últimos 7 dias de negócio (limpeza no fim de cada execução) e,
em cada dia, no máximo dois extratos: o da gravação e o da última outra execução (simulação ou recusa, #99).
As tabelas do domínio, o histórico SCD2 e as contagens por execução crescem devagar e ficam para sempre.

Medido com `npm run seed` (semente 42, 60 dias úteis, 54 gravados e 6 recusados pelas travas; 5 dos gravados com volume fora do normal, recusados antes sem a confirmação, #109), depois do `VACUUM FULL`,
já com o gerador do ADR-0007 (um pico de novos por mês), o backlog com a previsão do ADR-0010 e as edições das
equipes simuladas na trilha (`audit.alteracoes`, #126), a caixa de saída do ERP (`erp.extrato_entregue`, ADR-0015) e os
cinco parecidos desconhecidos do mundo, que geram aviso todo dia (#180):

| Schema      |      Tamanho | Maior tabela                           |
| ----------- | -----------: | -------------------------------------- |
| `raw`       |     148,6 MB | `raw.extrato_linhas`, 148,5 MB         |
| `staging`   |      46,7 MB | `staging.extrato`, 46,6 MB             |
| `audit`     |      44,3 MB | `audit.funil_linhas`, 36,3 MB          |
| `erp`       |      11,8 MB | `erp.repasses`, 7,4 MB                 |
| `crp`       |       5,5 MB | `crp.protocolos_historico`, 3,5 MB     |
| `analytics` |       0,3 MB | as seis views materializadas do painel |
| **Total**   | **257,2 MB** | 50 % de 0,5 GB                         |

A janela de 7 dias é ~92 % do banco; 60 dias de domínio e de trilha (`crp`, `audit.alteracoes`, `audit.execucoes`)
somam menos de 15 MB. Apagar a janela, porém, não devolve espaço: as linhas apagadas ficam no arquivo até um
`VACUUM`, e o PGlite não roda o autovacuum. Por isso, depois de cada gravação, o motor roda `VACUUM (ANALYZE)` nas
tabelas da janela (`devolverEspacoDaJanela`, #96), como `orv_engine`, com `MAINTAIN` (migration `0027`). O `VACUUM`
simples não devolve o arquivo ao sistema, mas deixa o espaço para o dia seguinte: com a janela cheia, o banco para de
crescer. Medido com `npm run seed` (semente 42), antes do `VACUUM FULL` do fim:

| Seed                   | Sem o `VACUUM` diário | Com o `VACUUM` diário | Dado vivo (`VACUUM FULL`) |
| ---------------------- | --------------------: | --------------------: | ------------------------: |
| 15 dias úteis          |              568,5 MB |              361,6 MB |                  225,3 MB |
| 60 dias úteis          |            2.346,4 MB |              371,6 MB |                  257,2 MB |
| Tempo do seed, 60 dias |                 483 s |                 558 s |                           |

A linha dos 60 dias com o `VACUUM` diário foi medida de novo com a caixa de saída do ERP (ADR-0015), que soma 3,9 MB
(antes dela, 339,0 MB e 251,4 MB), e com os cinco parecidos (#180), que somam 1,8 MB de dado vivo, quase todo em
`audit.avisos` (antes deles, 343,0 MB e 255,4 MB). O espaço livre antes do `VACUUM FULL` varia mais que o dado vivo, de
uma rodada para outra, e o tempo varia com a máquina.

Na Neon (28/12/2026, workflow "Seed do demo na Neon", #159), o mesmo seed deu o mesmo resultado (54 dias gravados,
6 recusados, 40 devoluções) e 257,0 MB depois do `VACUUM FULL`, mas levou 61 minutos: o runner do GitHub fica nos
EUA, e cada `UPDATE` de protocolo do motor e das equipes paga uma ida e volta até `sa-east-1` (#209).

O banco em operação fica perto do dado vivo, mais ~115 MB de espaço livre que o dia seguinte reaproveita: 372 MB, 73 %
de 0,5 GB, com a janela de 7 dias mantida. Na Neon o autovacuum faz o mesmo papel, e o `VACUUM` do motor garante que ele
não fique para trás depois das ~120 mil linhas apagadas por dia. O seed continua terminando com `VACUUM FULL`, para o
banco do demo nascer só com o que vale.

O seed grava cada dia uma vez, então a tabela acima não depende de quantas simulações o demo roda. Simulações
repetidas do mesmo dia (o caso do demo aberto, ADR-0004) foram medidas à parte, com a semente 42 e a CRP implantada,
seis vezes 05/01/2026 em `raw` + `staging` + `audit` (#99):

| Seis simulações do mesmo dia                                | Antes (uma cópia por simulação)    | Depois (a última por dia)      |
| ----------------------------------------------------------- | ---------------------------------- | ------------------------------ |
| Com `VACUUM` simples depois de cada uma (como o autovacuum) | 35 → 73 → 110 → 145 → 184 → 222 MB | 35 → 73 → 79 → 87 → 84 → 87 MB |
| Dado vivo (`VACUUM FULL`)                                   | 204 MB                             | 35 MB                          |

## 7. `demo` · o que existe só porque o demo é público

Fora do domínio da CRP (ADR-0004): nada aqui é regra de negócio, e tudo pode ser apagado sem perda. Migrations `0018`
e `0021`.

| Tabela            | Conteúdo                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `demo.limites`    | Limite de taxa por IP (ADR-0004, item 1): ação (enum `demo.acao_limitada`: `simulacao`, `edicao`, `download`), chave, início da janela fixa e contagem, com a chave primária nas três primeiras. A chave é o HMAC-SHA256 do IP com `RATE_LIMIT_SECRET`, e um `CHECK` recusa qualquer coisa que não seja 64 dígitos hexadecimais: o IP bruto não entra nem por engano             |
| `demo.simulacoes` | Cache das simulações pela aplicação (#129, ADR-0013): a execução (`audit.execucoes`), o dia, o defeito (enum `demo.defeito_da_simulacao`: `nenhum`, `extrato_filtrado`, `extrato_velho`), a assinatura e, em `protocolos` (jsonb), o antes e o depois de cada protocolo que a simulação mudaria, nas colunas da conferência de uma gravação. Único em (dia, defeito, assinatura) |

- A aplicação soma a contagem com um `INSERT … ON CONFLICT DO UPDATE` só, atômico entre instâncias do servidor. O
  pedido recusado também conta. Limites por IP: 5 simulações, 30 edições e 20 downloads a cada 10 minutos, ajustáveis
  por `ORV_LIMITE_SIMULACAO`, `ORV_LIMITE_EDICAO` e `ORV_LIMITE_DOWNLOAD` (`máximo/minutos`).
- O `orv_web` lê, insere e altera só a `contagem`; o `orv_engine` lê e apaga. Cada execução do motor, na limpeza,
  apaga as janelas que começaram há mais de um dia. A tabela fica com as janelas do último dia: poucas linhas por IP
  que usou o demo.
- A assinatura do cache junta a versão das regras, a gravação de onde vem o extrato e o maior id de
  `audit.alteracoes` e de `audit.alteracoes_cadastro`: qualquer edição de protocolo ou do cadastro invalida o cache.
  O `orv_simulacao` lê e insere; o `orv_web` só lê, para as abas da execução. Uma linha por simulação diferente:
  poucas por dia, porque a mesma simulação sai do cache.
- Uma simulação por vez: a transação da simulação pega `pg_try_advisory_xact_lock` (chave própria, diferente da
  trava da gravação), e quem chega com outra rodando recebe a recusa na hora.
