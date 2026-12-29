# Telas da aplicação

A aplicação é o "sistema da CRP" da Orvalia. Quem abre o link escolhe uma **persona** e opera o processo com os
dados sintéticos do dia de negócio atual.

## 1. Personas

| Persona                          | Vê   | Edita                                                                                                       | Como entra                                          |
| -------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Visitante**                    | Tudo | Nada. Roda simulações                                                                                       | Sem login                                           |
| **Analista do hub** (por região) | Tudo | `analista_hub`, `estagio_hub`, `obs_hub` dos protocolos **da sua região**                                   | Escolhe a persona e a região na tela de entrada     |
| **Analista da Central**          | Tudo | `analista_central`, `estagio_central`, `obs_central` de qualquer região                                     | Escolhe a persona                                   |
| **Gestão da CRP**                | Tudo | O cadastro: decide os avisos de parecido, tira e põe parceiro na carteira, troca e inativa analista (RN-13) | Escolhe a persona                                   |
| **Operador**                     | Tudo | Grava execuções, avança o calendário, programa defeitos, restaura o demo                                    | Login real (GitHub OAuth), só o dono do repositório |

As personas de demonstração usam uma sessão selada (cookie `httpOnly`, ADR-0004), e a região do hub vem dela, nunca do formulário. A autorização é sempre conferida **no
servidor**, a cada ação, e o banco tem a segunda camada (`modelo-de-dados.md`, seção 5). As ações da gestão rodam
no papel `orv_cadastro`, que o login da aplicação só alcança por `SET ROLE` ([ADR-0012](adr/0012-papel-da-gestao-do-cadastro.md)).

O operador entra pela tela `/operador` (fora da navegação), com login do GitHub conferido pelo ID numérico
([ADR-0014](adr/0014-acoes-do-operador.md)). Qualquer outra conta continua visitante.
Quando o motor recusa o dia atual do ERP pelo volume fora do normal, a tela mostra o dia, os volumes e o prazo para
gravar com a confirmação, que é o próximo avanço do ERP (#236).

## 2. Mapa das telas

| Rota                 | Tela                 | O que mostra / faz                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                  | **Início**           | O problema da Orvalia, a arquitetura em um diagrama, o dia de negócio atual, o aviso quando a CRP espera a confirmação de um dia recusado pelo volume (#250) e um roteiro de 3 minutos para explorar                                                                                                                                                          |
| `/painel`            | **Painel CRP**       | KPIs (abertos, concluídos na semana, taxa de conclusão, aging p50/p90), funil do último dia, backlog por região, gráfico de controle do volume diário com as anomalias marcadas, throughput semanal, previsão de backlog (com a linha interrompida no dia sem gravação) e os dias úteis sem gravação, com o motivo e a gravação que trouxe o movimento (#250) |
| `/execucoes`         | **Execuções**        | Histórico de execuções: modo, situação, hash, contagens, tempo por etapa, score de anomalia; acima da tabela, os dias úteis sem gravação (#250)                                                                                                                                                                                                               |
| `/execucoes/[id]`    | **Execução do dia**  | As abas da conferência (Novos, Atualizações, Conclusão, Para o arquivo, Para devolução, Quebras de regra, Por parceiro, Avisos, Descartados com motivo, Resumo) e o download `.xlsx`                                                                                                                                                                          |
| `/execucoes/simular` | **Simular**          | Roda o motor em modo simulação sobre o extrato do dia, opcionalmente com um defeito injetado, e mostra o resultado **sem gravar**                                                                                                                                                                                                                             |
| `/acompanhamento`    | **Acompanhamento**   | Uma guia por região (R01…R13), com filtros (fase, parceiro, idade, estágio). Os campos da equipe são editáveis conforme a persona, com o estágio escolhido do catálogo da equipe (RN-12), e todo o resto é só leitura                                                                                                                                         |
| `/protocolos/[id]`   | **Protocolo**        | Dados, linha do tempo das fases (SCD2) e todas as alterações (antes/depois, motor ou usuário)                                                                                                                                                                                                                                                                 |
| `/arquivo`           | **Arquivo**          | Concluídos por ano do depósito                                                                                                                                                                                                                                                                                                                                |
| `/devolucoes`        | **Devoluções**       | Devolvidos (abertos e concluídos) e os marcados em um estágio só, que ainda não são devolução                                                                                                                                                                                                                                                                 |
| `/quebras-de-regra`  | **Quebras de regra** | Protocolos com área ou status em branco, desde quando e em qual execução                                                                                                                                                                                                                                                                                      |
| `/cadastro`          | **Cadastro**         | Carteira, equipe, aliases e avisos de nome parecido. A gestão decide cada aviso (é da carteira / não é), mantém carteira e equipe e vê a trilha do cadastro (RN-13)                                                                                                                                                                                           |
| `/auditoria`         | **Auditoria**        | Todas as alterações, com filtro por protocolo, campo, origem e período                                                                                                                                                                                                                                                                                        |
| `/erp`               | **ERP Orvalia**      | A origem simulada, com visual de sistema legado: o extrato do dia (download CSV), o calendário e, para o operador, defeitos programados                                                                                                                                                                                                                       |
| `/sobre`             | **Sobre o projeto**  | Decisões (ADRs), modelo de dados e links para o código                                                                                                                                                                                                                                                                                                        |

## 3. Como o "mundo" da Orvalia anda no ar

O demo fica em [orvalia-crp.vercel.app](https://orvalia-crp.vercel.app), com o banco no branch `main` da Neon.

- O **calendário fictício** começa em `2026-01-05`, com 60 dias úteis já processados pelo seed. O painel nasce com
  histórico.
- Todo dia útil (real), o agendamento roda: `synth` avança o ERP um dia → exporta o EXR → o motor grava → refresh da
  camada analítica. O visitante sempre vê "um dia novo".
- **Dias sem gravação:** por mês, o gerador planta um extrato filtrado e um extrato velho, que as travas recusam de
  propósito, e um pico de novos, que o operador simulado do agendamento confirma (#249). O extrato seguinte traz o
  movimento do dia recusado, e nada se perde, mas o dia fica sem a própria foto: o painel e as execuções o mostram com
  o motivo e a gravação que o cobriu, sem inventar valor (#250).
- **Edições dos visitantes** (personas de analista) valem de verdade: um protocolo marcado `DEVOLVIDO` pelo hub **e**
  pela Central vai para devoluções na próxima execução. Por isso existe o botão "Simular agora", que mostra o efeito na
  hora, sem gravar.
- **Cadastro na demo:** a persona da gestão decide avisos, troca analistas e tira ou devolve parceiros, e a próxima
  gravação já usa o cadastro novo. Incluir parceiro ou analista com nome novo é só do operador (RN-13).
- **Restauração do demo:** uma vez por semana (e sob demanda pelo operador), o branch de banco de produção é reiniciado a
  partir do branch `seed` (ADR-0016). As edições somem e o mundo volta ao estado conhecido.
- **Proteções de uma demo pública** ([ADR-0004](adr/0004-seguranca-do-demo-publico.md)): limite de taxa por IP nas
  edições, nas simulações e nos downloads; uma simulação por vez, com cache; estágios só de uma lista fechada;
  observações de até 280 caracteres, exibidas como texto; planilhas exportadas sem fórmula vinda de visitante; nada
  de upload de arquivo.

## 4. Roteiro de 3 minutos (aparece na tela Início)

1. Abra o **Painel** e veja o funil do dia e o gráfico de controle. Clique numa anomalia.
2. Vá em **Execuções → Simular** e injete o defeito "extrato filtrado". A trava recusa a gravação e explica o motivo.
3. Entre como **Analista do hub R03**, abra um protocolo e marque `DEVOLVIDO`. Depois entre como **Central** e marque
   também.
4. Clique em **Simular agora**: o protocolo aparece em "Para devolução".
5. Abra o **Protocolo** e veja a linha do tempo e a trilha de auditoria com as suas duas alterações.

Cada passo é um teste de ponta a ponta (`apps/web/e2e/roteiro.e2e.ts`, `npm run e2e`), no CI, sobre a semente 42 com
11 dias gravados: o 11º, 19/01, é o pico de novos que o painel marca. Toda página do teste falha com violação da CSP,
erro no console ou resposta 4xx/5xx.

Fora do roteiro, `cadastro.e2e.ts` e `operador.e2e.ts` cobrem as telas que mudam dados com permissão própria (#179).
A gestão decide um aviso de parecido como "é dele" e vê o alias na carteira e na trilha, e o visitante continua só
lendo (RN-11, RN-13). O operador entra pelo GitHub, programa um defeito do ERP, vê o mesmo dia recusado, remove o
defeito e sai; outra conta, mesmo com o login do operador, continua visitante (ADR-0014). O GitHub, nesses testes, é
um dublê local (`apps/web/e2e/github-duble.ts`) que confere o `client_id`, o segredo, o PKCE e o código de uso único.

## 5. Diretrizes de interface

- Desktop primeiro (é ferramenta de operação), mas utilizável no celular para o painel e a leitura.
- Tabelas grandes com paginação e filtros no servidor. Nada de carregar 40 mil linhas no navegador.
- Números e datas no formato brasileiro. Valores em R$.
- Toda tela de dados diz **de qual dia de negócio** e de **qual execução** os números vêm.
- Tema claro e escuro, contraste AA e navegação por teclado nas tabelas editáveis. O
  `apps/web/e2e/acessibilidade.e2e.ts` passa o axe (WCAG 2.0 e 2.1, A e AA) nas telas do roteiro, nos dois temas, e
  edita um protocolo só pelo teclado. Passa também no cadastro da gestão e na tela do operador, com os controles
  que só eles veem.
