# pending-reconciliation

[![CI](https://github.com/PabloHoDev/pending-reconciliation/actions/workflows/ci.yml/badge.svg)](https://github.com/PabloHoDev/pending-reconciliation/actions/workflows/ci.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript estrito](https://img.shields.io/badge/TypeScript-estrito-3178C6?logo=typescript&logoColor=white)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)](LICENSE)

Motor de conciliação diária de repasses pendentes da **Orvalia Distribuição**, uma empresa fictícia, com banco de
dados e aplicação web para operar o processo de ponta a ponta. Tudo roda com **dados sintéticos** gerados por
semente.

**Demo no ar:** [orvalia-crp.vercel.app](https://orvalia-crp.vercel.app). O mundo avança um dia útil por dia, de
segunda a sexta, e volta ao estado de fábrica todo domingo. As edições dos visitantes duram até lá.

> [!NOTE]
> **Projeto de portfólio, com dados 100% sintéticos.** A Orvalia, as regiões, os parceiros, os analistas e os
> repasses são inventados por um gerador ([`packages/synth`](packages/synth)), sempre os mesmos para a mesma semente
> (`--seed 42`). Nenhum dado vem de empresa, pessoa ou sistema real, e não há banco de produção com dado de verdade
> por trás deste repositório. Qualquer pessoa reproduz o mundo inteiro na própria máquina, sem conta nem segredo:
> `npm ci`, `npm run seed -- --start 2026-01-05 --days 60 --seed 42`.

> **Situação:** em construção. As Etapas 0 a 6 de um roteiro que vai da 0 à 8 estão prontas (release `v0.5.0`): a
> fundação, o gerador do mundo sintético, o funil de regras, a resolução de entidades, a gravação dos estados,
> destinos, histórico e auditoria dos protocolos, a camada analítica e a interface web com as personas, testada de
> ponta a ponta. A Etapa 7 pôs o demo no ar em 28/12/2026, na Vercel com o banco na Neon, com o agendamento diário
> e a restauração semanal rodando; faltam o banco por PR no preview e a semana do agendamento no ar. Da Etapa 8, os
> [resultados medidos](#resultados) e os [aprendizados](#aprendizados) já estão aqui. Veja o
> [status por etapa](#status) e o [roteiro](docs/roadmap.md).

![O roteiro de 3 minutos: o painel com a anomalia, a simulação recusada pela trava, o DEVOLVIDO do hub e da Central, o "Simular agora" e a trilha do protocolo](docs/img/roteiro.gif)

_O roteiro de 3 minutos, gravado pelo `npm run gif:roteiro` sobre os mesmos 11 dias da semente 42 dos testes de
ponta a ponta._

## O problema

Todo dia o ERP da Orvalia exporta um extrato com cerca de 40 mil repasses. A Central de Repasses Pendentes (CRP)
precisa decidir o que é pendência nova de cada parceiro, atualizar as que já estão em acompanhamento, registrar
quando cada uma termina, arquivar as concluídas e separar as devolvidas, sem perder nenhum protocolo e com uma trilha
de auditoria.

Antes, isso era feito em planilhas compartilhadas, uma aba por região e macros rodadas à mão. Um protocolo podia
ficar em dois arquivos ou em nenhum, e ninguém sabia quem tinha mudado o quê. As 13 regras de negócio do processo
estão em [docs/negocio-orvalia.md](docs/negocio-orvalia.md).

## O que este projeto demonstra

- **Engenharia de dados:** camadas raw → staging → domínio → analytics, pipeline idempotente e transacional,
  histórico SCD2, orquestração diária e orçamento de armazenamento para o plano gratuito.
- **Ciência de dados:** dados sintéticos com distribuições realistas e gabarito, resolução de entidades avaliada por
  precisão e revocação, detecção de anomalias robusta e previsão com baseline.
- **Fullstack:** Next.js com autorização no servidor, permissões por coluna no banco, controle otimista de
  concorrência e testes de ponta a ponta.
- **Processo:** issues, PRs pequenos, Conventional Commits, ADRs, CI obrigatório e releases.

### Já no código

- **Regra de negócio garantida pelo banco, não só pelo código.** A fase do protocolo é uma coluna gerada a partir de
  área e status ([crp.ts](packages/db/src/schema/crp.ts)), e um teste compara a regra do banco com a do motor em
  todas as combinações ([fase.test.ts](packages/engine/src/fase.test.ts)).
- **Um destino por protocolo, pelo modelo.** Acompanhamento, arquivo e devoluções são uma tabela só, com chave
  primária no protocolo: estar em dois lugares é impossível ([ADR-0003](docs/adr/0003-destino-unico-por-protocolo.md)).
- **Idempotência no banco.** Um índice único parcial recusa uma segunda gravação do mesmo dia
  ([audit.ts](packages/db/src/schema/audit.ts)), e uma trava consultiva na transação deixa uma gravação por vez,
  para um dia anterior nunca terminar depois do seguinte ([ADR-0008](docs/adr/0008-uma-gravacao-por-vez.md)).
- **Planilha exportada sem fórmula de visitante.** Toda planilha e todo CSV saem de uma função só, que põe apóstrofo
  no texto que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro e grava o `.xlsx` com células de texto,
  sem fórmula; o download tem limite de taxa por IP ([exportacao.ts](apps/web/src/lib/exportacao.ts),
  [ADR-0004](docs/adr/0004-seguranca-do-demo-publico.md)).
- **Permissão por coluna no banco (RN-09).** Seis papéis com menor privilégio: o da aplicação só consegue alterar
  os campos das equipes no protocolo, mesmo com um bug no código, o da gestão só o cadastro (RN-13) e o da simulação
  não escreve na CRP. Um gatilho sobe a versão a cada alteração, para o
  controle otimista funcionar sem a aplicação escrever nela. A trilha de auditoria só recebe insert: nem o papel do
  motor reescreve o funil ou os avisos de uma execução passada. Tudo testado com `SET ROLE`
  ([papeis.test.ts](packages/db/src/papeis.test.ts)).
- **Produção protegida por construção.** Todo script abre o banco por `abrirBanco()`, que recusa a URL de produção
  fora de produção (e qualquer outra URL em produção), exige saber qual é o host de produção antes de conectar e
  nunca mostra a senha numa mensagem ([ambiente.ts](packages/db/src/ambiente.ts),
  [ADR-0002](docs/adr/0002-postgres-pglite-local-neon-no-ar.md)).
- **Um ERP simulado, reprodutível por semente.** Um mundo de 13 regiões e ~2 mil parceiros e um ERP de ~40 mil
  repasses que muda todo dia por uma cadeia de Markov de área e status ([ciclo.ts](packages/synth/src/ciclo.ts)), com
  sazonalidade, valores log-normais e reaberturas. Os testes guardam os hashes da semente 42, e eles batem no Windows
  e no Linux do CI ([erp.test.ts](packages/synth/src/erp.test.ts)). `npm run synth -- --advance` avança o ERP gravado
  um dia, sem refazer o aquecimento, e o teste prova que o dia sai igual ao da simulação contínua
  ([avanco.test.ts](packages/synth/src/avanco.test.ts)).
- **Extrato com defeitos de propósito e gabarito.** O CSV diário traz linhas repetidas, datas e valores ilegíveis,
  campos em branco, um extrato filtrado e um velho por mês. O gabarito diz o que o motor deve fazer com cada linha,
  calculado pelo parceiro verdadeiro, que o arquivo não traz, e sem importar o motor
  ([gabarito.ts](packages/synth/src/gabarito.ts)). Os nomes parecidos da RN-11 são erros de digitação plantados
  (letra trocada, a mais, a menos ou invertida), e nenhum outro parceiro de fora fica a uma edição da carteira: o
  gabarito conhece todos os avisos que existem ([nomes.ts](packages/synth/src/nomes.ts)).
- **Qualidade de dados medida contra o gabarito.** O contrato Zod de cada linha do extrato converte o texto do ERP
  em tipos e aponta os problemas; o teste confere que o motor acha exatamente os defeitos que o gerador pôs, na linha
  certa, e nenhum outro ([extrato.test.ts](packages/engine/src/extrato.test.ts)). O leitor do CSV é uma máquina de
  estados com teste de propriedade (ler o que foi escrito devolve os mesmos campos): aspa solta ou linha em branco
  não param o dia, e a recusa aponta a linha do arquivo ([csv.ts](packages/engine/src/csv.ts)).
- **Funil de regras com motivo por linha, conferido contra o gabarito.** O funil da RN-01 é uma função pura sobre as
  linhas tipadas: cada linha recebe o primeiro motivo que a barra (fora da carteira, área, status, data, backlog,
  ano sem base, já acompanhado, repetido, valor). Em 10 dias simulados, o motor cria exatamente os protocolos novos
  do gabarito, com a mesma contagem por motivo, guardando a própria memória do que já criou
  ([funil.test.ts](packages/engine/src/funil.test.ts)).
- **Resolução de entidades escolhida por avaliação, não por palpite.** O nome de fora a um erro de digitação de um
  parceiro da carteira vira aviso (RN-11). Quatro medidas foram comparadas em 200 mundos sintéticos (1.200
  parecidos e ~400 mil outros nomes): Damerau-Levenshtein normalizada, com limiar 0,94, teve precisão 0,991 e
  revocação 0,973, contra 0,721 de revocação da Levenshtein, que conta a inversão de letras como dois erros. A curva sai de
  `npm run avaliar:matching`, e a escolha está no [ADR-0005](docs/adr/0005-matching-de-parceiro-parecido.md). O
  aviso fecha o ciclo na tela do cadastro: a gestão diz se o nome é do parceiro (vira alias, e a grafia passa a nascer
  pela carteira) ou não (vira parceiro conhecido de fora), e o banco garante que um nome tenha um lugar só.
- **Implantação com menor privilégio e sem destruir nada.** A carga inicial da CRP é gravada como `orv_engine`, que
  não pode apagar: num banco que já tem dados, a implantação recusa sem mexer em nada. O destino de cada protocolo
  é decidido pelo gerador e conferido contra a fase que o próprio banco calcula
  ([implantacao.test.ts](packages/synth/src/implantacao.test.ts)).
- **Execução auditável, em camadas.** Cada execução do motor fica em `audit.execucoes` com o SHA-256 do extrato, as
  versões do motor e das regras e o tempo de cada etapa; o extrato passa por `raw` (texto como veio), `staging`
  (tipado, com os problemas ao lado) e o funil, numa transação só, com os avisos de nome parecido e de ano sem base
  em `audit.avisos`. As travas recusam o extrato velho e o filtrado, e
  só os últimos 7 dias de detalhe ficam no banco, com no máximo a gravação e a última simulação de cada dia: seis
  simulações do mesmo dia deixavam 204 MB vivos e agora deixam 35 MB ([execucao.test.ts](packages/engine/src/execucao.test.ts)).
- **Otimização medida, com prova de equivalência.** A carga do extrato em `raw`, `staging` e no funil passou a ir
  num parâmetro JSON só, desmontado pelo próprio banco: a gravação do dia caiu de 12,9 s para 5,7 s no PGlite
  (mediana de 7 repetições, `npm run medir:execucao`). Um hash de todas as tabelas depois de 3 dias gravados prova que
  o resultado não mudou ([ADR-0006](docs/adr/0006-carga-em-massa-por-json.md)).
- **Orçamento de armazenamento medido, não suposto.** `npm run seed` grava os 60 dias úteis da semente 42 com as
  equipes simuladas, como o demo vai nascer, e mede cada tabela. O banco fica com 257 MB, 50 % do plano gratuito.
  A medida mostrou que apagar a janela de 7 dias não devolvia espaço: sem compactar, eram 2,3 GB. Com um `VACUUM`
  nas tabelas da janela depois de cada gravação, o banco para de crescer quando a janela enche e fica em 372 MB nos
  mesmos 60 dias, perto dos 257 MB de dado vivo (#96).
- **Estados e destinos calculados por regra, conferidos contra o ERP simulado.** Uma função pura aplica o extrato
  aos protocolos da CRP: área e status sem apagar com vazio, data de conclusão fixa, reaberto com aviso, devolução
  antes do arquivo e quebras de regra apontadas. O teste compara as conclusões e reaberturas do motor com os eventos
  que o gerador simulou no ERP ([estados.ts](packages/engine/src/estados.ts),
  [execucao.test.ts](packages/engine/src/execucao.test.ts)).
- **Gravação numa transação só, conferida antes do commit.** No modo de gravação, o motor faz nascer os protocolos
  novos pelo cadastro (RN-01), aplica as mudanças com controle otimista (se uma equipe editou o protocolo no meio,
  refaz a tentativa num savepoint sobre a CRP relida, [ADR-0009](docs/adr/0009-gravacao-tolerante-a-edicoes.md)), fecha e abre os períodos do histórico e
  registra cada campo alterado. Antes do `COMMIT`, reconta no banco o que mudou e compara com o plano (ADR-0003). Um
  dia é gravado uma vez só, e nunca depois de um dia posterior. O teste grava 3 dias seguidos e confere a CRP contra
  o ERP simulado ([gravacao.test.ts](packages/engine/src/gravacao.test.ts)).
- **Painel atualizado depois do commit, sem arriscar a gravação (RN-10).** O schema `analytics` traz a consolidada
  (todos os protocolos, com a idade até o último dia gravado) e as views materializadas de idade por região e fase,
  entradas e conclusões por semana e tempo em cada fase, este juntando os períodos seguidos do histórico na mesma
  fase. O motor dá o refresh numa transação própria, com `MAINTAIN` e sem ser dono das views; se falhar, o dia fica
  gravado como `gravada_com_pendencia_painel` (código de saída 3), e `npm run painel` refaz o refresh e fecha a
  pendência. Cada gravação guarda a hora do refresh que a incluiu, então uma queda entre o `COMMIT` e o refresh também
  aparece. O teste recalcula cada view a partir da CRP e
  força a falha tirando a permissão ([gravacao.test.ts](packages/engine/src/gravacao.test.ts)). A tela do painel lê
  só essa camada, avisa quando o refresh ficou pendente e tem cada número conferido contra as tabelas de origem
  ([painel.test.ts](apps/web/src/servidor/painel.test.ts)).
- **Volume fora do normal, detectado pelo histórico e medido.** Cada execução compara os novos, as mudanças, os
  concluídos e as devoluções do dia com as 20 gravações anteriores, por z-score robusto (mediana e MAD) do volume por
  dia útil, para o dia seguinte a uma recusa não virar alarme. O gerador injeta um pico de novos por mês; contra ele,
  em 20 sementes, a detecção acha 98 % dos picos com alarme falso em 0,6 % dos dias comuns
  (`npm run avaliar:anomalias`, [ADR-0007](docs/adr/0007-anomalias-de-volume.md)). O motor grava o resultado em
  `audit.execucoes` e a `analytics.mv_volume_execucoes` o abre para o gráfico de controle
  ([anomalias.ts](packages/engine/src/anomalias.ts)). O dia anômalo só é gravado com confirmação: sem ela, a gravação
  é recusada com o código de saída 4 e a mensagem diz qual volume saiu da faixa; com `--confirmar-anomalia`, o dia
  entra e a execução guarda quem confirmou, num campo que o banco só aceita em gravação de dia anômalo (#109).
- **Previsão de backlog com o erro medido, e um baseline que não perdeu.** Cada gravação guarda o backlog por região
  e prevê os próximos 10 dias úteis com o erro que o modelo teve em cada horizonte na própria série. Em 20 sementes,
  41 modelos (ingênuo, sazonal, suavização simples e uma grade do Holt amortecido) foram medidos por backtest com
  origem móvel, e nenhum bateu o ingênuo (`npm run avaliar:previsao`,
  [ADR-0010](docs/adr/0010-previsao-de-backlog.md), [previsao.ts](packages/engine/src/previsao.ts)).
- **Equipes simuladas, com o gabarito da RN-07.** O gerador também faz o papel das equipes: edita o acompanhamento
  como a aplicação (`orv_web`, só os campos delas) e marca `DEVOLVIDO` em ~1 % dos protocolos nos dois estágios e em
  ~1 % num só. O teste confere que a gravação seguinte manda para devoluções exatamente os do gabarito
  ([equipes.ts](packages/synth/src/equipes.ts)).
- **Histórico e trilha com as regras no banco.** O histórico de fases é SCD tipo 2 com um período aberto por
  protocolo, garantido por índice único parcial, e a fase gerada pela mesma expressão do protocolo. A trilha de
  alterações exige a execução quando o autor é o motor e o usuário quando é uma pessoa, e recusa registro que não
  mudou nada ([crp.ts](packages/db/src/schema/crp.ts), [audit.ts](packages/db/src/schema/audit.ts)).
- **Estágio das equipes de uma lista fechada, conferida em três camadas (RN-12).** Cada equipe tem um catálogo de
  estágios, e os do arquivo são só do motor. O mesmo catálogo do domínio (`ESTAGIOS` em
  [dominio.ts](packages/db/src/schema/dominio.ts)) gera o `CHECK` do banco e é o que o gerador sorteia. Um gatilho
  recusa à aplicação o estágio do motor e a mudança fora do acompanhamento, também para os logins membros do
  `orv_web` ([papeis.test.ts](packages/db/src/papeis.test.ts)). A sequência de tratativas fica na trilha de auditoria
  ([ADR-0011](docs/adr/0011-observacao-e-trilha-das-tratativas.md)).
- **Edição das equipes conferida no servidor e registrada pelo banco (RN-09).** Na tela de acompanhamento, cada
  edição passa pela persona e pela região do cookie selado, pelo campo da equipe, pelo catálogo de estágios, pelo
  limite de taxa por IP e pela versão do protocolo; no conflito, a tela mostra o valor atual e pede para refazer
  ([autorizacao.ts](apps/web/src/servidor/autorizacao.ts), [edicao.ts](apps/web/src/servidor/edicao.ts)). Um gatilho
  grava cada campo alterado em `audit.alteracoes`, com quem fez ("persona X, IP com hash Y"), e recusa a edição sem
  autor, então nenhuma alteração da aplicação fica fora da trilha
  ([papeis.test.ts](packages/db/src/papeis.test.ts)).
- **Simulação aberta ao visitante sem abrir o banco.** "Simular agora" roda o motor sobre o extrato da última
  gravação num papel que não escreve na CRP, uma simulação por vez (trava consultiva na transação, sem fila) e com
  cache: a mesma simulação, sem edição nova, sai pronta e não gasta a cota do IP. Um extrato filtrado ou velho é
  recusado pela trava do motor, com o motivo na tela
  ([simulacao.ts](apps/web/src/servidor/simulacao.ts), [ADR-0013](docs/adr/0013-simulacao-pela-aplicacao.md)).
- **Cadastro mantido pela gestão da CRP, num papel próprio (RN-13).** Revisão dos avisos de parecido, entrada e
  saída de parceiro da carteira e troca de analista ficam com o `orv_cadastro`, com `INSERT` e `UPDATE` por coluna e
  sem `DELETE`. O login da aplicação o recebe sem herdar e só entra nele por `SET ROLE`. Gatilhos recusam o cadastro
  que pararia o motor e gravam cada mudança, com quem fez, em `audit.alteracoes_cadastro`. O parceiro que sai da
  carteira não gera protocolo novo, e os dele seguem atualizados
  ([ADR-0012](docs/adr/0012-papel-da-gestao-do-cadastro.md), [papeis.test.ts](packages/db/src/papeis.test.ts)).
- **Histórico da `main` conferido no PR.** O título do PR vira o commit do _Squash and merge_, então um check
  recusa título fora de Conventional Commits, template sem preencher, `Closes #` sem número e assinatura de
  ferramenta no corpo. A busca de termos sensíveis, rodada antes de cada push, procura a mesma assinatura nas
  mensagens dos commits da branch ([pr.ts](scripts/pr.ts), [assinatura.ts](scripts/assinatura.ts)).
- **Termos sensíveis buscados também no CI.** A lista fica fora do Git e entra no job por um segredo, num arquivo
  temporário que o job apaga. A busca passa pelos arquivos, por todo o histórico, pelas mensagens de commit e pelo
  título e corpo do PR. A saída diz só o número do termo, omite o caminho de arquivo que tenha um, e cada termo vira
  máscara do log. Um autoteste com um termo de mentira prova, a cada rodada, que a busca falha e não mostra o termo
  (#173, [checar-termos.ts](scripts/checar-termos.ts)).
- **Testes com o ID da regra no nome** (`RN-04: o banco deriva a fase de área + status`), rodando num Postgres de
  verdade (PGlite), sem Docker.
- **Dois drivers, o mesmo banco.** Os scripts usam o PGlite; a aplicação usa sempre o `pg`, também na máquina, onde
  o `npm run db:servir` serve o `.pglite/` pelo protocolo do Postgres. Um job do CI com Postgres 17 de verdade grava
  dois dias pelo `pg` e confere que o banco fica igual, no hash, ao gravado no PGlite. Nenhum erro de conexão mostra a
  URL ([ADR-0002](docs/adr/0002-postgres-pglite-local-neon-no-ar.md), [postgres.ts](packages/db/src/postgres.ts)).

## Resultados

Medidos sobre o mundo sintético, e qualquer pessoa reproduz cada linha pelo comando ao lado. A régua é o gabarito do
gerador, que não importa o motor: o código que avalia não é o código avaliado.

| O que foi medido                    | Resultado                                                                                                                                  | Como reproduzir                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Qualidade de dados                  | O motor acha exatamente os defeitos que o gerador pôs no extrato, na linha certa, e nenhum outro                                           | [extrato.test.ts](packages/engine/src/extrato.test.ts)                                                     |
| Funil de regras (RN-01)             | Em 10 dias, exatamente os protocolos novos do gabarito, com a mesma contagem por motivo                                                    | [funil.test.ts](packages/engine/src/funil.test.ts)                                                         |
| Aviso de parceiro parecido (RN-11)  | Precisão 0,991 e revocação 0,973 (Damerau, limiar 0,94) em 200 mundos com 1.200 parecidos; a Levenshtein ficou em 0,721 de revocação       | `npm run avaliar:matching -- --sementes 200` ([ADR-0005](docs/adr/0005-matching-de-parceiro-parecido.md))  |
| Anomalias de volume                 | 98 dos 100 picos plantados achados, com 11 alarmes falsos em 20 séries de 120 dias (precisão 0,899, revocação 0,980)                       | `npm run avaliar:anomalias -- --sementes 20 --dias 120` ([ADR-0007](docs/adr/0007-anomalias-de-volume.md)) |
| Previsão de backlog                 | Erro médio de 11 protocolos em 1 dia e de 37 em 10 dias (2,2 % do backlog); nenhum dos 41 modelos comparados bateu o ingênuo               | `npm run avaliar:previsao -- --sementes 20 --dias 120` ([ADR-0010](docs/adr/0010-previsao-de-backlog.md))  |
| Gravação de um dia (~40 mil linhas) | De 12,9 s para 5,7 s (mediana de 7 repetições), com o banco igual por hash antes e depois                                                  | `npm run medir:execucao -- --repeticoes 7` ([ADR-0006](docs/adr/0006-carga-em-massa-por-json.md))          |
| Armazenamento em 60 dias            | 257 MB de dado vivo e 372 MB em operação, no 0,5 GB do plano gratuito; sem o `VACUUM` depois de cada gravação, eram 2,3 GB                 | `npm run seed -- --start 2026-01-05 --days 60 --seed 42` ([modelo de dados](docs/modelo-de-dados.md))      |
| Testes                              | 949 no Vitest e 20 no roteiro de ponta a ponta, que falha com erro no console, violação de CSP ou de WCAG AA; tudo roda em cada PR         | `npm run check`, `npm run e2e`                                                                             |
| Segurança                           | Auditoria do código e dos workflows antes do deploy, sem achado crítico ou alto; os 5 achados (2 médios, 2 baixos e 1 melhoria) corrigidos | [auditoria](docs/auditoria-de-seguranca.md)                                                                |

A simulação pela tela, medida no ar (#141): 7,7 s sobre o extrato inteiro, numa função da Vercel em São Paulo, contra
300 s do plano; com cache, volta na hora ([ADR-0004](docs/adr/0004-seguranca-do-demo-publico.md)). Falta a semana do
agendamento diário no ar (#139).

## Aprendizados

Decisões revisitadas pelo caminho e o que cada uma ensinou:

- **A régua também tem bug.** Na primeira avaliação do matching, nenhuma medida passava de 0,4 de precisão: o
  gerador criava uns 3 nomes parecidos por acaso em cada mundo, e o gabarito não os conhecia. O motor estava sendo
  punido por acertar. Antes de escolher a medida, foi preciso corrigir o gerador (#62). Com dado sintético, o
  gabarito é código, e código precisa de teste.
- **O limiar muda quando o custo do erro muda.** A detecção de anomalias usava 3,5, o valor de referência do método.
  Quando o dia anômalo passou a exigir confirmação antes de gravar (#109), cada alarme falso virou trabalho para
  alguém, e o limiar subiu para 4: 11 alarmes em vez de 19, para os mesmos 98 picos.
- **Medir também o caminho que ninguém percorre.** A avaliação das anomalias supunha que alguém confirmaria cada
  pico. No ar, sem operador, o pico de 31/03 não confirmado recusou também o dia seguinte, e a avaliação nunca tinha
  medido esse caso: em 20 séries, eram 107 recusas em cascata. Com o desconto do volume já avaliado (#248), são 2.
- **O modelo mais simples ganhou.** Dos 41 modelos de previsão comparados, nenhum bateu o ingênuo ("amanhã igual a
  hoje"). O painel mostra o ingênuo, com o erro medido em cada horizonte, em vez de um modelo mais sofisticado que
  não acerta mais.
- **Apagar não devolve espaço.** A janela de 7 dias apagava o extrato bruto, mas o banco continuava crescendo: 2,3 GB
  em 60 dias. O `VACUUM` depois de cada gravação resolveu e mostrou outra armadilha: sem o privilégio `MAINTAIN`, o
  Postgres pula a tabela sem erro, e por isso o motor confere o privilégio antes (#96).
- **A mensagem de erro pode vazar o dado.** O erro de uma carga em massa trazia os parâmetros da consulta, que eram o
  extrato inteiro do dia. Agora, toda mensagem que vai para o log ou para a auditoria passa por uma função que traz a
  causa do Postgres e nunca os parâmetros (#101).
- **O banco de teste não reproduz tudo.** O PGlite tem uma conexão só, e a corrida entre duas gravações nunca acontece
  nele. O teste confere a ordem da trava, e o job "Postgres de verdade" roda o caminho do driver `pg` num Postgres de
  verdade, como dono do banco sem superusuário.
- **Na nuvem, quem migra não é superusuário.** Na Neon, o dono do banco é membro de todos os papéis com `ADMIN`. Um
  gatilho que perguntasse "é membro do papel da aplicação?" trataria o dono como a aplicação. Os gatilhos passaram a
  perguntar "usa os privilégios do papel?" (`pg_has_role(…, 'USAGE')`), e o CI passou a migrar sem superusuário
  (#159).
- **O que roda junto na máquina roda separado no ar.** Na máquina, o avanço do ERP e o motor dividem a mesma pasta. No
  GitHub Actions, cada rodada tem o próprio disco, que some com ela. O último extrato entregue passou a ficar no banco
  ([ADR-0015](docs/adr/0015-extrato-entregue-no-banco.md)). Pelo mesmo motivo de dar a cada parte só o que ela usa,
  as migrations saíram do build da Vercel para o Actions, e a Vercel só conhece o login da aplicação
  ([ADR-0017](docs/adr/0017-deploy-na-vercel-e-migrations-no-ar.md)).
- **O demo precisa sobreviver ao visitante.** Com um nome só na fila de avisos, o primeiro visitante que o decidisse
  esvaziava a fila até a restauração semanal. O mundo ganhou cinco parecidos desconhecidos (#180), e a avaliação do
  matching foi refeita com eles.

## Arquitetura-alvo

```mermaid
flowchart LR
  ERP["ERP Orvalia<br/>(simulado)"] -- "extrato diário CSV" --> M["Motor de conciliação<br/>qualidade · matching · funil · estados"]
  M --> DB[("Postgres<br/>raw → staging → crp → analytics")]
  DB --> W["Aplicação web<br/>painel · operação · auditoria"]
  W -- "campos de cada equipe" --> DB
```

- **Motor** em TypeScript: funções puras, regras versionadas, simulação por padrão e gravação numa transação só.
- **Banco** Postgres em schemas por camada, com histórico SCD2, auditoria antes/depois e papéis com permissão por
  coluna ([modelo de dados](docs/modelo-de-dados.md)).
- **Aplicação** Next.js com personas (hub regional, Central, gestão da CRP, operador) e o Painel CRP
  ([telas](docs/telas.md)), sempre pelo driver `pg`.
- **Um mundo vivo:** no ar, o calendário fictício avança um dia útil por dia, via agendamento.

## Status

| Etapa | Entrega                                                | Status          |
| ----- | ------------------------------------------------------ | --------------- |
| 0     | Fundação: monorepo, Drizzle, PGlite e CI completo      | ✅ pronta       |
| 1     | Gerador sintético do mundo e do ERP diário (`v0.1.0`)  | ✅ pronta       |
| 2     | Qualidade de dados e funil de regras                   | ✅ pronta       |
| 3     | Resolução de entidades avaliada (`v0.2.0`)             | ✅ pronta       |
| 4     | Estados, destinos, SCD2, auditoria e travas (`v0.3.0`) | ✅ pronta       |
| 5     | Camada analítica, anomalias e previsão (`v0.4.0`)      | ✅ pronta       |
| 6     | Interface web com personas (`v0.5.0`)                  | ✅ pronta       |
| 7     | Deploy, cron diário e restauração do demo (`v0.9.0`)   | 🚧 em andamento |
| 8     | README final, resultados e release (`v1.0.0`)          | 🚧 em andamento |

A Etapa 1 está pronta: `npm run synth` gera o mundo (regiões, filiais, equipe e parceiros, com os nomes parecidos
da RN-11), simula o ERP dia a dia por uma cadeia de Markov e entrega um extrato EXR em CSV por dia útil, com defeitos
de propósito e o gabarito do que o motor deve fazer (release [`v0.1.0`](https://github.com/PabloHoDev/pending-reconciliation/releases/tag/v0.1.0)).

A Etapa 2 também está pronta. `npm run implantar` grava a CRP inicial (o cadastro e ~4,4 mil protocolos, com os
concluídos no arquivo), e `npm run engine -- --date 2026-01-05` roda o motor em simulação: carrega o extrato do dia
em `raw`, aplica o contrato (Zod) em `staging`, com os problemas de qualidade de cada linha, e passa tudo pelo funil
da RN-01, gravando a contagem e o motivo de cada linha em `audit`. Extrato de outro dia ou filtrado é recusado. Os
testes conferem contra o gabarito os defeitos achados, o funil e os protocolos novos.

A Etapa 3 também está pronta. O funil avisa o parceiro de nome parecido (RN-11), com a medida e o limiar escolhidos
pela avaliação do [ADR-0005](docs/adr/0005-matching-de-parceiro-parecido.md). A CRP guarda os parceiros de fora
que já conhece (`crp.parceiros_fora`, trazidos pela implantação), que não geram aviso, e cada execução grava os
avisos em `audit.avisos`. As Etapas 2 e 3 fecham a release
[`v0.2.0`](https://github.com/PabloHoDev/pending-reconciliation/releases/tag/v0.2.0).

A Etapa 4 também está pronta. O motor aplica o extrato aos protocolos da CRP (área e status, data de conclusão,
reabertos, arquivo e devoluções) e, com `--mode gravacao`, grava o dia numa transação só: protocolos novos, mudanças
com controle otimista, histórico SCD2 das fases e cada campo alterado em `audit.alteracoes`, recontados no banco
antes do `COMMIT`. Cada dia é gravado uma vez só e em ordem. `npm run equipes` simula as edições das equipes, com o
`DEVOLVIDO` da RN-07, para exercitar as devoluções. A Etapa 4 fecha a release
[`v0.3.0`](https://github.com/PabloHoDev/pending-reconciliation/releases/tag/v0.3.0).

A Etapa 5 também está pronta. Cada gravação atualiza, depois do `COMMIT`, a camada que o painel vai ler: a
`analytics.consolidada` e as views de idade do acompanhamento, de entradas e conclusões por semana, de tempo em cada
fase, de volume e de backlog. O motor avalia o volume de cada execução contra as gravações anteriores e marca o que
está fora do normal, e prevê o backlog dos
próximos dias úteis com o erro medido. A Etapa 5 fecha a release
[`v0.4.0`](https://github.com/PabloHoDev/pending-reconciliation/releases/tag/v0.4.0).

**Interpretação.** O volume diário da Orvalia tem forma (segunda-feira e fim de mês recebem mais), mas o backlog
não: as conclusões acompanham as entradas, e o saldo de um dia para o outro não tem tendência que dure. Por isso a
melhor previsão medida é a mais simples, "amanhã como hoje", e o que ela informa é a faixa: em 10 dias úteis, o
backlog total costuma estar a ~2 % do atual, e o de uma região a ~7 %. Um dia fora dessa faixa é sinal para olhar o
gráfico de controle: ou entrou um pico de novos, que a detecção de anomalias marca, ou as conclusões pararam. Os
números vêm do gerador; com dados reais, a mesma avaliação diria se algum modelo passa a bater o baseline.

A Etapa 6 também está pronta:

- a base da interface: Tailwind, shadcn/ui, tema, formatos brasileiros e tabela paginada no servidor;
- a entrada por persona, com sessão selada e autorização no servidor;
- o limite de taxa por IP no Postgres;
- o catálogo de estágios das equipes (RN-12);
- a gestão do cadastro num papel próprio (RN-13);
- o driver `pg`, pelo qual a aplicação conecta ao banco também na máquina;
- a tela de acompanhamento, uma guia por região, com filtros e a edição dos campos das equipes gravada na trilha de
  auditoria (#126);
- o painel da CRP, lendo só a camada analítica: indicadores, funil do último dia, gráfico de controle do volume com as
  anomalias, backlog por região, throughput semanal e previsão de backlog, cada número conferido em teste contra as
  tabelas de origem (#127);
- as execuções e a conferência do dia: o histórico, as dez abas de cada execução (conferidas em teste contra as
  contagens do motor) e o download em `.xlsx` ou CSV, sem fórmula e com limite de taxa por IP (#128);
- a simulação pela aplicação: a tela Simular, com defeito injetado (extrato filtrado ou velho) recusado pela trava, e
  o botão "Simular agora" do acompanhamento, que mostra na hora o efeito das edições, uma por vez e com cache (#129);
- o protocolo, com os dados, a linha do tempo das fases (os períodos do histórico SCD2, conferidos em teste contra o
  banco) e as alterações, e a auditoria, com todas as alterações filtradas e paginadas no servidor (#130);
- as consultas da CRP: o arquivo por ano do depósito, as devoluções (devolvidos e marcados em um estágio ou nos dois) e
  as quebras de regra, cada linha com o dia de negócio e a gravação de origem, sobre views do banco testadas contra a
  RN-06, a RN-07 e a RN-08 (#131);
- o cadastro pela gestão da CRP: a fila dos avisos de parceiro parecido, em que "é dele" vira alias do parceiro (e a
  grafia passa a nascer pela carteira na gravação seguinte) e "não é" vira parceiro conhecido de fora, mais a troca
  de analistas, a entrada e saída de parceiros e analistas e a trilha do cadastro, tudo num papel próprio do banco
  (#132);
- as telas Início, ERP Orvalia e Sobre: o roteiro de 3 minutos, a origem com o extrato de cada dia para baixar e as
  decisões do projeto (#134);
- o operador: login pelo GitHub, conferido pelo ID numérico em cada ação. Gravar o dia, avançar o ERP e restaurar o
  demo disparam os workflows do agendamento, e os defeitos do ERP são programados num papel próprio do banco
  ([ADR-0014](docs/adr/0014-acoes-do-operador.md), #133);
- os cabeçalhos de segurança e a CSP com nonce, sem `'unsafe-eval'` (#135);
- os testes de ponta a ponta no Playwright: um por passo do roteiro de 3 minutos, o axe (WCAG AA) nas telas dele, nos
  dois temas, e nenhuma violação da CSP nem erro no console em página nenhuma (#136). O cadastro da gestão e as
  ações do operador também têm o seu: a decisão de um aviso até o alias na carteira e na trilha, e o login do
  operador por um dublê do GitHub que só a máquina local aceita, com a outra conta recusada (#179).

A Etapa 6 fecha a release
[`v0.5.0`](https://github.com/PabloHoDev/pending-reconciliation/releases/tag/v0.5.0).

A Etapa 7 (deploy, #10) pôs o demo no ar em 28/12/2026, em [orvalia-crp.vercel.app](https://orvalia-crp.vercel.app). No código:

- as migrations com o dono do banco sem superusuário, como na Neon, provadas no PGlite e no Postgres do CI (#159);
- o workflow manual do seed no branch `seed` da Neon, com a medida do tamanho no resumo (#159);
- o último extrato entregue no banco, para o avanço e a gravação rodarem em rodadas separadas
  ([ADR-0015](docs/adr/0015-extrato-entregue-no-banco.md));
- o agendamento diário, com as etapas que a tela do operador dispara, os avisos de trava, de volume e de painel, e o
  runbook no CONTRIBUTING (#139);
- o operador simulado do agendamento, que confirma só o pico de novos plantado pelo gerador, para o demo não ficar
  com um dia sem gravação por mês; o alarme que o gerador não explica continua esperando uma pessoa (#249);
- os dias úteis sem gravação no painel e nas execuções, com o motivo e a gravação que trouxe o movimento, a linha do
  backlog interrompida neles em vez de um valor inventado e o aviso da tela inicial quando a CRP espera uma
  confirmação (#250);
- a restauração semanal do demo pela API da Neon, com o `seed` como pai do `main` e sem branch de backup
  ([ADR-0016](docs/adr/0016-branches-da-neon-e-restauracao.md), #140);
- as migrations no ar pelo GitHub Actions, no `seed`, no `main` e no branch de cada preview, com a Vercel só com o
  login da aplicação ([ADR-0017](docs/adr/0017-deploy-na-vercel-e-migrations-no-ar.md), #138);
- a [auditoria de segurança](docs/auditoria-de-seguranca.md) do código e dos workflows, sem achado crítico ou alto, e
  o `npm audit` no CI (#142).

No ar:

- o banco na Neon, em São Paulo: o seed de 60 dias no branch `seed`, em 61 minutos e com 257 MB, e o `main` restaurado
  dele, com os logins `orv_app` e `orv_agendamento` (#159, #140);
- o agendamento diário, que já gravou os primeiros dias na produção (#139);
- a aplicação na Vercel com as funções em São Paulo, a `DATABASE_URL` do `orv_app` cadastrada à mão e os cabeçalhos
  de segurança conferidos (#138, #142, [emenda do ADR-0017](docs/adr/0017-deploy-na-vercel-e-migrations-no-ar.md));
- o login do operador, com o OAuth App do GitHub e o token das ações: gravar o dia pela tela já disparou o workflow
  na produção. O dia recusado pelo volume fora do normal aparece na tela do operador, com o prazo para confirmar (#236).

Faltam o banco por PR no preview, criado pelo GitHub Actions (#228), a semana do agendamento e a primeira restauração
de domingo no ar (#139, #140).

A Etapa 8 começou pelos [resultados medidos](#resultados) e pelos [aprendizados](#aprendizados), com os números
dos ADRs reunidos numa tabela, e pelo GIF do roteiro de 3 minutos, no topo. Faltam o guia de estudos (#160) e a
release `v1.0.0`, que vem depois do demo no ar (#11).

## Stack

| Camada     | Em uso                                                                                     | Planejado                       |
| ---------- | ------------------------------------------------------------------------------------------ | ------------------------------- |
| Linguagem  | TypeScript estrito, Node.js 24, npm workspaces                                             |                                 |
| Banco      | Postgres via PGlite (local e testes) e driver `pg`, Drizzle ORM e migrations; Neon no ar   | Um branch da Neon por PR (#228) |
| Aplicação  | Next.js (App Router), React, Tailwind CSS, shadcn/ui e ECharts; Zod nos contratos do motor |                                 |
| Testes     | Vitest; Playwright e axe-core no roteiro de ponta a ponta                                  |                                 |
| Qualidade  | ESLint, Prettier, GitHub Actions, Gitleaks, CodeQL, Dependabot                             |                                 |
| Hospedagem | Vercel (funções em São Paulo) e GitHub Actions agendado                                    |                                 |

## Decisões de arquitetura

| ADR                                                          | Decisão                                                                                                           |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| [0001](docs/adr/0001-stack-nextjs-typescript-monorepo.md)    | Uma linguagem do gerador à tela: TypeScript, Next.js e monorepo                                                   |
| [0002](docs/adr/0002-postgres-pglite-local-neon-no-ar.md)    | Postgres em todos os ambientes: PGlite no local e nos testes, Neon no ar; a aplicação sempre pelo driver `pg`     |
| [0003](docs/adr/0003-destino-unico-por-protocolo.md)         | Um destino por protocolo, garantido pela chave primária em vez de por código                                      |
| [0004](docs/adr/0004-seguranca-do-demo-publico.md)           | Segurança do demo aberto: limite de taxa no Postgres, sessão selada e operador pelo ID do GitHub                  |
| [0005](docs/adr/0005-matching-de-parceiro-parecido.md)       | Aviso de parceiro parecido por Damerau-Levenshtein normalizada, limiar 0,94, escolhido por avaliação              |
| [0006](docs/adr/0006-carga-em-massa-por-json.md)             | Carga em massa do extrato por um parâmetro JSON, sem `COPY`: a gravação do dia de 12,9 s para 5,7 s               |
| [0007](docs/adr/0007-anomalias-de-volume.md)                 | Anomalias de volume por z-score robusto calculadas pelo motor; o dia anômalo só é gravado com confirmação         |
| [0008](docs/adr/0008-uma-gravacao-por-vez.md)                | Uma gravação por vez, por trava consultiva na transação, para os dias nunca saírem de ordem                       |
| [0009](docs/adr/0009-gravacao-tolerante-a-edicoes.md)        | Edição das equipes no meio da gravação: a tentativa é refeita num savepoint, sobre a CRP relida                   |
| [0010](docs/adr/0010-previsao-de-backlog.md)                 | Previsão de backlog: o ingênuo, com o erro medido; nenhum dos 41 modelos comparados o bateu                       |
| [0011](docs/adr/0011-observacao-e-trilha-das-tratativas.md)  | Observação num campo só; a sequência de tratativas é a trilha de auditoria, mostrada na linha do tempo            |
| [0012](docs/adr/0012-papel-da-gestao-do-cadastro.md)         | Gestão do cadastro num papel próprio, que o login da aplicação só alcança por `SET ROLE`, com trilha por gatilho  |
| [0013](docs/adr/0013-simulacao-pela-aplicacao.md)            | Simulação pela aplicação num papel que não escreve na CRP, uma por vez e com cache invalidado por qualquer edição |
| [0014](docs/adr/0014-acoes-do-operador.md)                   | Operador pelo GitHub com login próprio (state e PKCE); gravar, avançar e restaurar pelos workflows                |
| [0015](docs/adr/0015-extrato-entregue-no-banco.md)           | O último extrato entregue fica no banco, para o avanço e o motor rodarem em rodadas separadas no ar               |
| [0016](docs/adr/0016-branches-da-neon-e-restauracao.md)      | O `seed` é o pai do `main` na Neon, e a restauração volta o `main` ao pai, sem branch de backup                   |
| [0017](docs/adr/0017-deploy-na-vercel-e-migrations-no-ar.md) | A Vercel só conhece o login da aplicação, e as migrations rodam no GitHub Actions, no `seed` e depois no `main`   |

## Estrutura

```
apps/web          Aplicação Next.js
packages/engine   Motor de conciliação: regras puras, sem servidor web
packages/synth    Mundo Orvalia, ERP diário, extrato EXR e gabarito, reprodutíveis por semente
packages/db       Esquema Drizzle, migrations, papéis do banco e conexão por ambiente
docs/             Negócio, modelo de dados, telas, roteiro e ADRs
```

## Como rodar

Requer Node.js 24 (veja `.nvmrc`). Não precisa instalar banco: o local usa Postgres embutido (PGlite). A aplicação
conecta nele pelo `npm run db:servir`; copie o `.env.example` para `apps/web/.env.local` com
`DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres` e `ORV_AMBIENTE=local`. Com o servidor no ar, os
scripts usam o mesmo par de variáveis (abrir a pasta direto é recusado).

```bash
npm ci              # instala exatamente o que está no lockfile
npm run check       # format, lint, typecheck e testes, igual ao CI
npm run db:migrate  # cria o banco local em .pglite/ com o esquema atual
npm run synth -- --start 2026-01-05 --days 60 --seed 42  # mundo, ERP e extratos (~600 MB em data/raw/synth/)
npm run synth -- --advance  # avança o ERP gravado um dia útil (o passo do agendamento diário)
npm run implantar   # implantação da CRP: cadastro, parceiros de fora conhecidos e carga inicial, uma vez só
npm run engine -- --date 2026-01-05  # motor em simulação sobre o extrato do dia
npm run engine -- --date 2026-01-05 --mode gravacao  # grava o dia na CRP (um por vez, em ordem)
npm run engine -- --date 2026-01-05 --mode gravacao --confirmar-anomalia "quem e por quê"  # grava o dia anômalo
npm run painel      # refaz o refresh do painel e fecha a pendência, se a gravação saiu com 3 (RN-10)
npm run equipes -- --date 2026-01-05  # as equipes editam o acompanhamento (DEVOLVIDO da RN-07)
npm run seed -- --start 2026-01-05 --days 60 --seed 42  # num banco vazio: tudo acima, 60 dias gravados (~12 min)
npm run avaliar:matching -- --sementes 200  # precisão × revocação do aviso de nome parecido (RN-11)
npm run avaliar:anomalias -- --sementes 20 --dias 120  # detecção de anomalias de volume contra os picos do gerador
npm run avaliar:previsao -- --sementes 20 --dias 120   # erro de cada modelo de previsão de backlog, por horizonte
npm run medir:execucao -- --repeticoes 7    # tempo de cada etapa da gravação de um dia (ADR-0006)
npm run db:servir   # serve o .pglite/ pelo protocolo do Postgres em 127.0.0.1:5433, para a aplicação
npm run dev         # aplicação web em http://localhost:3000 (com o db:servir e o apps/web/.env.local)
npm run build       # build de produção da aplicação, igual ao CI
npm run gif:roteiro # build e o GIF do roteiro em docs/img/roteiro.gif (precisa do ffmpeg)
npm run e2e         # build e roteiro de 3 minutos no Playwright, com axe, sobre 11 dias semeados (#136)
```

Na primeira vez, `npx playwright install chromium` (em `apps/web`) baixa o navegador. Com um Chromium já instalado
de outra versão (ou o Edge, que também é Chromium), aponte `ORV_E2E_CHROMIUM` para o executável.

## Documentação

| Documento                                                | Conteúdo                                               |
| -------------------------------------------------------- | ------------------------------------------------------ |
| [Negócio da Orvalia](docs/negocio-orvalia.md)            | Empresa, extrato e regras de negócio (RN-01…RN-13)     |
| [Modelo de dados](docs/modelo-de-dados.md)               | Schemas por camada, tabelas, restrições e permissões   |
| [Telas](docs/telas.md)                                   | Personas, telas e como o demo funciona no ar           |
| [Roteiro](docs/roadmap.md)                               | Etapas, critérios de pronto e marcos                   |
| [Auditoria de segurança](docs/auditoria-de-seguranca.md) | Auditoria antes do deploy: método, achados e correções |
| [Como contribuir](CONTRIBUTING.md)                       | Fluxo de issues, branches, commits e PRs               |
| [Segurança](SECURITY.md)                                 | Escopo e como reportar uma falha sem expô-la           |

## Autor

Feito por [@PabloHoDev](https://github.com/PabloHoDev) como projeto de portfólio fullstack.

## Licença

[MIT](LICENSE). O código pode ser reutilizado, desde que o aviso de copyright e a licença acompanhem as cópias.
