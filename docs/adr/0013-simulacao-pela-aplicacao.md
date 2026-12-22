# ADR-0013 · Simulação pela aplicação num papel próprio, com cache e uma por vez

- **Status:** aceito
- **Data:** 2026-12-21

## Contexto

O visitante roda o motor em modo simulação pela tela Simular e pelo botão "Simular agora" do acompanhamento (#129).
Assim ele vê a trava da seção 4 recusar um extrato com defeito e vê o efeito das próprias edições sem gravar nada.
O ADR-0004, item 1, já dizia que a simulação é a ação mais cara do sistema: limite por IP, uma por vez e cache.
Faltava decidir três coisas.

1. **Com qual papel ela roda.** O motor roda como `orv_engine`, que escreve na CRP. O login da aplicação é do
   `orv_web`, que não alcança `raw` nem `staging` e só altera as seis colunas das equipes (RN-09).
2. **De onde vem o extrato.** A aplicação não gera extrato e não lê arquivo do disco. O extrato de cada gravação fica
   em `raw` por 7 dias de negócio.
3. **O que invalida o cache.** O ADR-0004 propôs a maior `versao` dos protocolos. Mas uma edição num protocolo que não
   é o de maior versão não muda esse máximo, e o cache devolveria um resultado velho.

## Decisão

**Um papel de grupo próprio, `orv_simulacao`, com o que a simulação precisa e nada da gravação. O login da aplicação
recebe esse papel sem herdar, como o `orv_cadastro` (ADR-0012).**

- **Permissões** (migration `0021`):
  - na CRP, lê só a carteira, os parceiros de fora e os protocolos, sem escrever;
  - em `raw` e `staging`, lê, insere e apaga a janela, sem alterar;
  - em `audit`, lê tudo, abre e fecha a execução, insere funil, avisos e quebras, e apaga só `audit.funil_linhas`;
  - em `demo`, lê e insere em `demo.simulacoes` e apaga as janelas velhas de `demo.limites`, como o motor faz em
    toda execução.
- **Deploy:** `GRANT orv_simulacao TO <login> WITH INHERIT FALSE, SET TRUE`. A simulação abre a transação com
  `SET LOCAL ROLE orv_simulacao`.
- **Motor:** `simular(db, entrada, { papel })` recebe o papel. A gravação roda sempre como `orv_engine`.
- **Extrato:** a simulação parte do extrato da última gravação. O CSV é remontado a partir de `raw.extrato_linhas`,
  com o cabeçalho e as aspas de quando o arquivo chegou. Ela simula esse mesmo dia contra a CRP de agora: os
  protocolos já existem, e o que muda é o efeito das edições feitas desde a gravação (RN-07).
- **Defeitos:**
  - `extrato_filtrado` usa uma amostra espaçada e sempre igual, de 3 mil linhas;
  - `extrato_velho` usa o extrato do dia gravado antes, com o nome do arquivo de hoje.

  A trava do motor recusa os dois com o motivo. O defeito vale só para aquela simulação e não muda o ERP.

- **Uma por vez:** a simulação pega `pg_try_advisory_xact_lock` numa transação de fora. O motor roda dentro dela, com
  as transações dele virando savepoints. Quem chega com outra simulação rodando recebe a recusa na hora, sem fila. A
  trava se solta no `COMMIT` ou no `ROLLBACK`, então uma função serverless que cai não deixa a trava presa. A chave é
  diferente da trava da gravação (ADR-0008): uma não espera a outra.
- **Cache** (`demo.simulacoes`): a chave é o dia, o defeito e uma assinatura. A assinatura junta:
  - a versão das regras;
  - a gravação de onde vem o extrato;
  - o maior id de `audit.alteracoes`;
  - o maior id de `audit.alteracoes_cadastro`.

  As duas trilhas só recebem insert. Qualquer edição de protocolo, em qualquer um deles, ou do cadastro muda a
  assinatura. Isso vale para a simulação recusada também, porque ela é tão determinística quanto a que roda.

- **A cota:** o cache é consultado antes do limite por IP. Repetir a mesma simulação não gasta a cota. Pedido
  malformado não chega nem ao cache.
- **A lista que a simulação mostra:** a simulação não grava na CRP, então guarda no cache o antes e o depois de cada
  protocolo que ela mudaria. As colunas são as mesmas que a conferência de uma gravação lê do histórico (SCD2). As
  abas da execução mostram a lista igual à de uma gravação, e o download sai pela mesma função.

## Alternativas consideradas

| Opção                                                      | Por que não                                                                                                                                  |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Dar ao login da aplicação o `orv_engine`                   | Um bug no servidor gravaria na CRP. O papel do motor escreve em todos os protocolos, e a aplicação só precisa ler                            |
| Dar ao `orv_web` `raw`, `staging` e a escrita em `audit`   | Toda requisição, de qualquer persona, poderia carregar extratos e abrir execuções. O papel deixaria de ser uma camada                        |
| `pg_try_advisory_lock` de sessão (o que o ADR-0004 propôs) | Com pool de conexões, a trava fica com a conexão, e não com o pedido. Uma função que cai no meio deixa a conexão travada até o pool fechá-la |
| A maior `versao` dos protocolos como chave do cache        | Não muda quando a edição é num protocolo que não é o de maior versão, e não vê o cadastro                                                    |
| Gerar o extrato do dia pelo `synth` na aplicação           | Levaria o gerador para dentro da aplicação, e o extrato que o motor gravou já está em `raw`                                                  |
| Guardar a lista inteira do resultado em `audit`            | `audit` é a trilha do motor. A lista da simulação é só do demo e pode sumir sem perda, como tudo em `demo`                                   |

## Consequências

- O `papeis.test.ts` confere o que o `orv_simulacao` alcança em cada schema. Confere também que ele não escreve na
  CRP e que, no `demo`, cada tabela tem só os papéis previstos.
- O `simulacao.test.ts` (web) roda sobre a semente 42 e mostra:
  - o protocolo marcado `DEVOLVIDO` na aba de devolução, sem a CRP mudar;
  - o cache sem execução nova e sem gastar a cota;
  - a edição que invalida o cache;
  - as duas recusas da trava.
- A recusa amigável da segunda simulação simultânea precisa de duas conexões de verdade, porque o PGlite tem uma
  sessão só e a trava é reentrante nela. O teste roda no job `postgres` do CI, no `banco.test.ts`.
- O motor passou a importar a própria versão do `package.json`, em vez de ler o arquivo do disco. A aplicação
  empacota a execução, e o empacotador resolve o JSON.
- A tela ERP Orvalia (#134) mostra o calendário e baixa o extrato de cada dia, que só existe em `raw`. Ela usa o
  mesmo papel, numa transação `read only`: o `orv_web` continua sem `raw`, e a tela não carrega nem apaga nada.
- Uma simulação ocupa uma conexão do pool por alguns segundos. O tempo na plataforma continua para medir no deploy
  (ADR-0004, #141).
