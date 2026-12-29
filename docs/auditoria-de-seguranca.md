# Auditoria de segurança antes do deploy (#142)

- **Data:** 2026-12-26, sobre a `main` depois do #197
- **Escopo:** a aplicação (`apps/web/src`, sem os testes), os workflows (`.github/workflows`), as permissões do banco
  (`packages/db/drizzle`) e os scripts que falam com a Neon (`scripts/neon.ts`, `scripts/restaurar-demo.ts`)
- **Fora do escopo:** os cabeçalhos e a CSP na URL de produção, que ainda não existe. Esses ficam para a segunda parte
  do #142, depois do deploy (#138).

## Método

Leitura arquivo por arquivo do lado do servidor, nesta ordem: sessão e selo, login do operador, autorização e escrita,
rotas de download, simulação, consultas e workflows. O código do navegador entrou pelos greps de pré-filtro
(`dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `NEXT_PUBLIC_`, `redirect(`), e nenhum deles achou uso
de risco. A leitura foi guiada por cinco perguntas:

1. **Entrada sem tratamento.** Toda entrada é validada no servidor?
2. **Permissões do banco.** O login da aplicação tem só o que precisa?
3. **Autorização.** A decisão é tomada no servidor, ou só no navegador?
4. **Segredos.** Algum aparece no código, no pacote do navegador, nos logs ou no CI?
5. **Acesso a dado alheio.** Uma rota entrega dado sem conferir quem pede?

Também rodaram o `npm audit`, sem vulnerabilidade, e os scanners que o CI já roda: Gitleaks, CodeQL com
`security-extended` e a busca de termos sensíveis.

**Modelo de ameaça do demo (ADR-0004).** As personas são públicas: qualquer visitante escolhe ser hub, Central ou
gestão, e os dados são todos sintéticos. A proteção não está em quem entra, e sim em cinco lugares:

- o que cada persona pode fazer, conferido no servidor;
- o papel do banco de cada ação;
- a trilha de quem fez;
- o limite de taxa por IP;
- a restauração semanal.

O único papel com conta de verdade é o operador, pelo GitHub.

## Resultado

**Nenhum achado crítico ou alto.** Os quatro achados abaixo foram corrigidos neste PR.

| #   | Severidade | Onde                               | Achado                                                                                                                                                                                                                                            | Correção                                                                                                        |
| --- | ---------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | Médio      | `agendamento.yml`, `seed-neon.yml` | Os segredos do banco iam para o `$GITHUB_ENV` antes do `npm ci`, então os scripts de instalação de qualquer dependência rodavam com a URL do banco de produção, ou a do dono do `seed`, no ambiente.                                              | Os segredos entram depois do `npm ci`.                                                                          |
| 2   | Médio      | `seed-neon.yml`                    | O workflow manual podia rodar o código de qualquer branch com a URL do dono do `seed`, que é a fonte da produção (ADR-0016).                                                                                                                      | Só roda na `main`, no environment `seed`, que guarda a `NEON_SEED_URL` e fica restrito à `main` (CONTRIBUTING). |
| 3   | Baixo      | `packages/db/src/ambiente.ts`      | `decidirConexao` aceitava, em preview e produção, uma URL sem `sslmode`. A Neon recusa conexão sem TLS, mas o código não garantia isso.                                                                                                           | Fora da máquina, a URL precisa de `sslmode=require`, `verify-ca` ou `verify-full` (ADR-0002).                   |
| 4   | Baixo      | `apps/web/src/servidor/erp.ts`     | `/erp/extrato?dia=2026-02-31` passava pela validação (o `Date.parse` aceita 31 de fevereiro), gastava a cota de download e quebrava com 500 no `::date` do Postgres. O erro não vazava detalhe, mas uma entrada inválida virava erro do servidor. | O dia tem que sair igual da data, como já fazia `defeitos.ts`. O teste do download reproduz o caso.             |
| 5   | Melhoria   | `.github/workflows/ci.yml`         | O CI não barrava um PR que trouxesse dependência com vulnerabilidade conhecida: o Dependabot só avisa depois.                                                                                                                                     | Job "Dependências (npm audit)", com `--audit-level=high`, sobre o lockfile.                                     |

## O que foi conferido e está em ordem

| Categoria              | O que foi visto                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entrada                | Zod em toda Server Action e rota. A paginação só aceita os tamanhos de uma lista. A busca escapa os curingas do `ILIKE` e tem tamanho máximo. O motivo da confirmação não aceita caractere de controle. O workflow recebe as entradas só por variável de ambiente.                                      |
| SQL                    | Todo valor vai como parâmetro do Drizzle. O `sql.raw` aparece só com constantes (`SET LOCAL ROLE` com o nome do papel e a lista de situações). A ordenação vem de SQL fixo, nunca da URL. A coluna do `UPDATE` sai de um `switch`, nunca do pedido.                                                     |
| Banco                  | Um papel por função (`orv_web`, `orv_cadastro`, `orv_simulacao`, `orv_operador`), alcançado por `SET LOCAL ROLE`. Permissão por coluna nas edições. Nenhuma função `SECURITY DEFINER` e nenhum `GRANT … TO PUBLIC`. A trilha é gravada por gatilho na mesma transação, e a edição sem autor é recusada. |
| Autorização            | Persona e região saem do cookie selado, nunca do formulário. O protocolo de outra região recebe a mesma resposta que o inexistente. Toda ação do operador chama `autorizarOperador` (ID numérico contra `OPERATOR_GITHUB_ID`) antes de abrir transação ou chamar o GitHub.                              |
| Sessão                 | Cookies AES-256-GCM, com chave por HKDF para cada finalidade. `httpOnly`, `SameSite=Lax` e, em produção, `Secure` e `__Host-`. Validade de 8 h, e a emissão no futuro é recusada.                                                                                                                       |
| Login do operador      | OAuth com PKCE (S256) e `state` comparado em tempo constante, servindo uma vez só. Nenhum `scope` é pedido. O token é usado uma vez e não é guardado, e só o avatar do domínio do GitHub entra na tela. O dublê de testes só vale em `local` e em loopback.                                             |
| Segredos               | Nenhum segredo no código, e nenhum `NEXT_PUBLIC_`. As mensagens de conexão tiram a URL e a senha (`semSegredo`). A chave da Neon nunca vai para a saída. O IP vira HMAC antes de qualquer consulta e nunca é gravado.                                                                                   |
| Abuso                  | Limite de taxa por IP no Postgres, atômico (`INSERT … ON CONFLICT`), e o pedido recusado também conta. Uma simulação por vez (`pg_try_advisory_xact_lock`), com cache antes da cota. A tabela de limites é limpa a cada gravação.                                                                       |
| Exportação             | Toda planilha e CSV sai de `paraXlsx`/`paraCsv`, que neutraliza fórmula. O nome do arquivo no `Content-Disposition` passa por uma lista branca. As respostas levam `no-store` e `nosniff`.                                                                                                              |
| Cabeçalhos (no código) | CSP com nonce por requisição e `strict-dynamic`, sem `unsafe-eval` em produção. `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff`, `Referrer-Policy` e `Permissions-Policy`, e sem `X-Powered-By`.                                                                                                 |
| CI                     | Actions fixadas por SHA, `permissions: contents: read` e `persist-credentials: false`. Nenhum `pull_request_target`. O token padrão dos workflows só lê. Os workflows do banco só rodam na `main`, no environment.                                                                                      |

## Fica para depois do deploy

- Cabeçalhos e CSP conferidos na URL de produção (segunda parte do #142).
- Criar os environments `production` e `seed`, restritos à `main` em Deployment branches (CONTRIBUTING, "Branches da
  Neon e implantação"). Sem isso, o `if` do workflow é a única barreira.
- Tornar obrigatório o check "Dependências (npm audit)" na proteção da `main`, depois de ele rodar verde nos PRs.

## Conferência dos painéis (#232)

A leitura do repositório não alcança o que fica nos painéis da Vercel, da Neon e do GitHub. Os quatro itens abaixo
seguem o passo a passo do CONTRIBUTING ("Conferência dos segredos e papéis do ar"), feito pelo dono do repositório,
sem copiar valor nenhum. A consulta dos papéis tem o resultado esperado no CONTRIBUTING, e o
`scripts/conferencia-dos-papeis.test.ts` prova que ela dá esse resultado com os logins criados como ali se manda.

| Item                                                                            | Data | Resultado  |
| ------------------------------------------------------------------------------- | ---- | ---------- |
| Vercel: cada variável no seu ambiente; segredos do preview diferentes           |      | a conferir |
| Neon: `NEON_API_KEY` com escopo só deste projeto                                |      | a conferir |
| Neon: papéis do `orv_app` e do `orv_agendamento`, no `seed` e no `main`         |      | a conferir |
| GitHub: `ORV_ACOES_TOKEN` _fine-grained_, só deste repositório e só com Actions |      | a conferir |
