# ADR-0016 · Branches da Neon: o `seed` é o pai, e a restauração volta o `main` ao pai

- **Status:** aceito
- **Data:** 2026-12-26

## Contexto

O demo volta ao estado conhecido uma vez por semana e quando o operador pede (#140, `telas.md`, seção 3): o branch
`main` da Neon, que é a produção, volta ao estado do branch `seed`, onde o mundo sintético foi semeado (#159). O plano
previa o `seed` como filho do `main` e a restauração pelo console. A documentação da API de restauração da Neon mostra
três coisas que mudam isso:

- restaurar um branch que **tem filhos** exige guardar o estado anterior num branch novo (`preserve_under_name`), e os
  filhos passam para ele. Com o `seed` filho do `main`, toda restauração criaria um branch, e o plano gratuito tem 10
  por projeto;
- o branch restaurado mantém o ID, o nome e o endpoint, então a URL de conexão não muda. As conexões abertas caem e
  voltam depois;
- a restauração troca todos os dados e o esquema. Um login criado por SQL (`CREATE ROLE`) é dado do banco: se nascer
  no `main`, some na primeira restauração.

## Decisão

1. **O `seed` é o pai.** O branch padrão do projeto passa a se chamar `seed`, e o `main` nasce dele, como filho. É no
   `seed` que rodam as migrations e o seed (`seed-neon.yml`), e é nele que nascem os logins da aplicação (`orv_app`,
   #138) e do agendamento (`orv_agendamento`, #139). A restauração os leva para o `main` junto com o mundo.
2. **O `main` não tem filhos.** Os previews por PR (#138) nascem do `seed`, com o mundo limpo, e nunca do `main`, que
   tem as edições dos visitantes.
3. **A restauração é pela API**, no workflow `restauracao.yml` (semanal, domingo, e pelo "Restaurar agora" do
   operador): `POST /projects/{id}/branches/{main}/restore` com `source_branch_id` do `seed` e sem
   `preserve_under_name`, e depois a espera das operações até o fim. O script (`scripts/neon.ts`) recusa um `main`
   com filhos em vez de criar o backup, e só repete o pedido quando a Neon responde 423 (outra operação em curso,
   nada aplicado), porque o pedido não é idempotente.
4. **A ordem da implantação** evita o ovo e a galinha do host da produção, que o seed precisa conhecer
   (`ORV_HOST_PRODUCAO`, ADR-0002): renomear o padrão para `seed`; criar o `main` a partir dele, ainda vazio; guardar
   os segredos; semear o `seed`; criar os logins no `seed`; e rodar a restauração, que é também o primeiro teste dela.
5. A restauração divide o grupo de concorrência com o agendamento diário (`agendamento-diario`), para nunca trocar o
   banco no meio da gravação agendada do dia.

## Alternativas consideradas

| Alternativa                                          | Por que não                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `seed` filho do `main`, com `preserve_under_name`    | Um branch novo por semana, e os filhos (o próprio `seed`) mudam para o backup, que não se apaga enquanto tiver filhos.               |
| Restaurar pelo console, à mão                        | O "Restaurar agora" do operador e a rotina semanal ficariam com uma pessoa. O workflow roda sozinho e deixa a rodada registrada.     |
| Recarregar o banco por SQL (apagar e semear de novo) | O seed de 60 dias leva minutos e escreve centenas de MB; a restauração da Neon troca o branch inteiro sem copiar dado.               |
| `seed` como segundo branch raiz                      | Funciona, mas o `main` restaurado vira filho do `seed` de qualquer jeito, e o padrão do projeto ficaria sendo um branch sem o mundo. |

## Consequências

- Nenhum branch novo nasce da restauração, e o projeto fica com o `seed`, o `main` e os previews.
- Login novo no ar nasce no `seed`. Criado no `main`, ele dura só até a próxima restauração.
- A janela de histórico do plano gratuito (6 h) não importa à restauração, que volta ao estado atual do `seed`, e não a
  um ponto no tempo.
- Refazer o próprio `seed` é raro, porque o mundo sai sempre igual da semente. Se for preciso, ele volta a um ponto
  antes do seed pelo console, dentro da janela de histórico, ou o projeto é recriado.
- O `neon.test.ts` cobre a restauração com uma API falsa: o pedido sem `preserve_under_name`, a recusa com filhos e da
  topologia antiga, a repetição só no 423, e a operação que falha ou não termina.
