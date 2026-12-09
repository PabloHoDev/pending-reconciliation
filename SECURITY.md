# Segurança

## Escopo

Este é um projeto de portfólio. Ele roda só com **dados sintéticos** da Orvalia Distribuição, uma empresa fictícia:
não há dado pessoal, financeiro ou de cliente real no repositório nem no demo.

Ainda assim, falhas de segurança são tratadas a sério, principalmente as que afetariam o demo no ar:

- autorização: uma persona editando o que não é dela (RN-09) ou chegando a uma ação do operador;
- injeção (SQL, HTML, fórmula em planilha exportada);
- segredo exposto no código, no histórico ou no build;
- abuso das ações públicas (simulação e edição) que derrube ou encareça o demo.

## Como reportar

**Não abra uma issue pública.** Use o reporte privado do GitHub:
[Security → Report a vulnerability](https://github.com/PabloHoDev/pending-reconciliation/security/advisories/new).

Inclua o que for possível: o que é a falha, como reproduzir (persona, tela, passos) e o impacto esperado.

## O que esperar

- Confirmação de recebimento em até 7 dias.
- Correção num PR com um teste que reproduz a falha, como todo bug do projeto.
- Crédito no aviso de segurança, se você quiser.

Só teste contra o seu próprio ambiente local (`npm run dev`) ou contra o demo, sem automatizar volume de
requisições. Nada de engenharia social nem de ataque à infraestrutura dos provedores (GitHub, Vercel, Neon).

## O que já protege o repositório

- Gitleaks em todo PR e varredura de segredos com bloqueio de push no GitHub.
- CodeQL (consultas `security-extended`) em todo PR, na `main` e semanalmente.
- Dependabot para dependências npm e GitHub Actions, com actions fixadas por SHA.
- Busca local de termos sensíveis antes do push (`npm run check:termos:historico`).
- Conexão por ambiente: scripts abrem o banco só por `abrirBanco()`, que recusa o banco de produção fora de produção
  ([ADR-0002](docs/adr/0002-postgres-pglite-local-neon-no-ar.md)).
- Papéis do banco com menor privilégio: a aplicação só consegue alterar os campos das equipes, mesmo com um bug no
  código (RN-09, [modelo de dados](docs/modelo-de-dados.md), seção 5).
