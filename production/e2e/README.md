# e2e de produção

Specs Playwright contra a API e a web reais.

- **Primeiro acesso:** quem nasce por `/organizations/bootstrap` é obrigado a trocar a senha. Entre com
  `primeiroAcesso(page, email, senhaInicial)` (`tests/helpers/login.ts`); nas entradas seguintes a mesma
  função usa a senha nova. Não pule a troca pelo banco nem mude o produto para isso.
- **Rodada em pilha descartável:** `montar.sh`, no dossiê `cmcrm-67-telas` da casa (fora do repositório).
- **Specs que semeiam o banco (`botoes-2412`):** `CMCRM_E2E_PG_CONTAINER` diz o contêiner do Postgres e `CMCRM_E2E_PG_DB` o banco (padrão `cmcrm_test`).
