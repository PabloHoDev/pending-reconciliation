# ADR-0014 · Ações do operador: login próprio com GitHub, execução pelos workflows

- **Status:** aceito
- **Data:** 2026-12-23

## Contexto

O operador grava o dia, avança o ERP, programa defeitos e restaura o demo (`telas.md`, seção 1, #133). O ADR-0004,
item 5, decidiu o login com GitHub conferido pelo ID numérico, com o Auth.js. Faltava decidir três coisas.

1. **Como fazer o login.** O Auth.js para o App Router (v5) ainda está em beta. A aplicação já tem um selo de sessão
   próprio (AES-256-GCM, ADR-0004, item 4), e o operador precisa de uma informação só do GitHub: o ID da conta.
2. **Onde rodam gravar, avançar e restaurar.** O login da aplicação tem só o `orv_web`, e os papéis que ela alcança por
   `SET ROLE` não escrevem na CRP nem no `erp` (ADR-0012, ADR-0013). O avanço do ERP lê o extrato do dia anterior do
   disco, e a gravação de um dia inteiro pode passar do tempo de uma função serverless (#141).
3. **Como programar um defeito.** Os defeitos do arquivo inteiro saem do sorteio da semente, e só o gerador
   (`orv_synth`) escreve no `erp`.

## Decisão

**O login é feito pela própria aplicação, com OAuth do GitHub, `state` e PKCE. Gravar, avançar e restaurar disparam os
workflows do agendamento. Programar defeito usa um papel novo e pequeno, `orv_operador`.**

- **Login** (`apps/web/src/servidor/github.ts`):
  - a rota `/operador/entrar` guarda o `state` e o verificador PKCE num cookie selado de 10 minutos e manda ao GitHub,
    sem pedir escopo;
  - na volta (`/operador/retorno`), o `state` tem que ser o do cookie, que é apagado na hora. O código é trocado pelo
    token, e o token serve só para ler o ID da conta. Ele não é guardado;
  - só a conta com o `OPERATOR_GITHUB_ID` ganha a sessão de operador, num cookie selado próprio. Qualquer outra conta
    continua visitante, sem cookie novo.
- **Selo por finalidade:** a persona, o operador e o login em andamento usam chaves diferentes, derivadas do mesmo
  `SESSION_SECRET` com rótulos próprios. Um cookie não abre como outro.
- **Autorização na própria ação:** cada ação chama `autorizarOperador`, que confere o ID da sessão contra o
  `OPERATOR_GITHUB_ID` do servidor. A recusa é a mesma para quem não entrou e para a conta que não é a do operador.
- **Gravar, avançar e restaurar** (`apps/web/src/servidor/despacho.ts`): a aplicação dispara o `workflow_dispatch` na
  `main`, com um token só deste repositório e só de Actions (`ORV_ACOES_TOKEN`). O contrato:
  - `agendamento.yml` (#139), com a entrada `etapa`: `avancar` (`synth --advance`, como `orv_synth`) ou `gravar` (o
    motor grava o dia e atualiza o painel, como `orv_engine`, com a trava do ADR-0008);
  - `restauracao.yml` (#140), sem entradas: o "Restaurar agora".

  Enquanto os workflows não existem na `main`, a ação responde que eles chegam com a Etapa 7.

- **Defeito programado:** o `orv_operador` (migration `0024`) lê `erp.calendario` e lê, insere e apaga
  `erp.defeitos_programados`, e nada mais. O login da aplicação o recebe sem herdar
  (`GRANT orv_operador TO <login> WITH INHERIT FALSE, SET TRUE`). A aplicação só aceita dia útil depois do atual e só
  remove defeito futuro. O `synth --advance` usa o defeito programado do dia no lugar do sorteio da semente.

## Alternativas consideradas

| Opção                                                                 | Por que não                                                                                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth.js v5                                                            | Ainda em beta, com sessão e cookies próprios ao lado do selo que a aplicação já tem. Para ler um ID, o fluxo de duas chamadas fica mais claro  |
| Dar ao login da aplicação o `orv_engine` e o `orv_synth` por SET ROLE | Um bug no servidor gravaria na CRP ou mexeria no ERP inteiro. O avanço precisa do extrato anterior em disco, e a gravação pode passar do tempo |
| Programar defeito disparando um workflow                              | Para escrever uma linha, um workflow inteiro, e a tela ainda precisaria ler o `erp` para mostrar o que está programado                         |
| Conferir o operador pelo login do GitHub                              | O login pode ser trocado e depois registrado por outra pessoa (ADR-0004)                                                                       |

## Consequências

- O `operador.test.ts` mostra que o visitante, a outra conta (mesmo com o login igual) e o servidor sem
  `OPERATOR_GITHUB_ID` são recusados em cada ação, sem chegar ao GitHub nem ao banco. Mostra também o `state`, o PKCE,
  o cookie de uma finalidade que não abre como outra e o contrato dos workflows.
- O `papeis.test.ts` confere o que o `orv_operador` alcança. O `avanco.test.ts` mostra o defeito programado valendo
  no lugar do sorteio, e a simulação sem defeito programado continua igual à contínua.
- O callback do OAuth App é a URL pública mais `/operador/retorno`. Um preview com outro domínio não faz login de
  operador, e o operador usa a URL de produção.
- O login inteiro também tem teste de ponta a ponta (#179), contra um dublê local do GitHub. O endereço dele vem de
  `ORV_GITHUB_DUBLE`, que a aplicação só aceita com `ORV_AMBIENTE=local` e um endereço `http` de loopback; fora
  disso, o login do operador fica desligado, em vez de cair no GitHub de verdade. Um preview ou a produção com a
  variável errada não abre o login a um servidor de fora.
- Gravar pela tela aceita o motivo da confirmação de anomalia (#109). O servidor monta `confirmar_anomalia` com o login
  e o ID do GitHub da sessão conferida, mais o motivo (uma linha, de 10 a 120 caracteres), e o workflow o repassa ao
  motor. Quem confirma nunca vem do formulário.
- `#139` e `#140` passam a ter o `workflow_dispatch` com estas entradas como parte do contrato.
