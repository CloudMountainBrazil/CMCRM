# CMCRM 16 — Hardening do Realm do Keycloak (Fase 13, doc 14 §8.6)

**Status:** concluída (com 1 item retido, decisão pendente) · **Data:** 14/08/2026 ·
**Executor:** Fase 13, aberta por decisão do dono após a Fase 12 (auditoria, doc 15) ·
**Fecha:** doc 14 §4.3 itens 53, 55, 56; parcial no item 54; abre os itens 58 e 59.

## 1. Objetivo

A Fase 12 (doc 15) auditou o realm do Keycloak e registrou 3 Altos + 1 Médio, todos com
recomendação, mas **nenhum corrigido** — era fase de auditoria, não de correção. O dono
decidiu abrir esta fase (Fase 13) para aplicar as correções.

## 2. O que foi corrigido (aplicado via Admin REST API, `PUT`, verificado ao vivo)

| Item do §4.3 | Antes | Depois | Realm |
|---|---|---|---|
| 53 — política de senha ausente | `passwordPolicy: ""` | `"length(12) and notUsername and notEmail and passwordHistory(5)"` | `cmcrm` |
| 53 — política de senha ausente | `passwordPolicy: ""` | `"length(14) and notUsername and notEmail and passwordHistory(5)"` (mais rígida — superadmin do servidor inteiro) | `master` |
| 55 — força bruta desligada | `bruteForceProtected: false` | `bruteForceProtected: true` (parâmetros já existiam: `maxFailureWaitSeconds: 900`, `failureFactor: 30` etc.) | `cmcrm` e `master` |
| 56 — `sslRequired`/refresh token | `sslRequired: "none"` | `sslRequired: "external"` (alinhado ao `master`) | `cmcrm` |
| 56 — `sslRequired`/refresh token | `revokeRefreshToken: false` | `revokeRefreshToken: true`, `refreshTokenMaxReuse: 0` | `cmcrm` |
| 54 — MFA nunca exigida (**parcial**) | `CONFIGURE_TOTP` `defaultAction: false` | `defaultAction: true` — **só para usuários novos**, criados a partir de agora | `cmcrm` |

Evidência bruta (antes/depois, via `GET /admin/realms/{realm}`) em
`docs/evidence/fase13-hardening-keycloak/`.

## 3. O que NÃO foi corrigido agora — item 54, parte retroativa (decisão pendente)

A recomendação original (doc 15, item 54) tinha duas partes: (a) exigir MFA para
**usuários novos** — feito, item acima; (b) **exigir retroativamente** dos usuários já
existentes com papel `org_admin`/e-mail mestre e do superadmin do `master`. A parte (b)
**não foi aplicada** — verificação concreta de blast radius antes de mexer, não
julgamento a priori:

- **O e-mail mestre de dev (`admin@cmcrm-dev.test`, `DEV_USER_EMAIL`) é a mesma conta que
  toda a suíte e2e usa para logar de verdade via Playwright**
  (`e2e/tests/login.spec.ts` e praticamente todos os outros specs preenchem `#password`
  na tela hospedada real do Keycloak). Se essa conta ganhasse `requiredActions:
  ["CONFIGURE_TOTP"]` agora, o próximo login exibiria a tela de configuração de OTP em
  vez do App Shell — **toda a suíte e2e do programa (60+ specs) pararia de funcionar**,
  não por regressão de produto, mas porque o fluxo de login automatizado não sabe
  configurar um autenticador.
- **O superadmin do `master` (`KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD`) é usado em
  runtime pela própria API do CMCRM** — `apps/api/src/modules/identity/infrastructure/
  keycloak-admin.service.ts` autentica contra o realm `master` via `grant_type=password`
  para desativar/reativar/criar usuário e gerenciar membership de organização (ver achado
  novo, item 58, abaixo). O fluxo de **direct grant do Keycloak recusa a emissão de token
  quando há required action pendente** ("Account is not fully set up") — aplicar OTP
  retroativo nesta conta **quebraria a funcionalidade real de ciclo de vida de usuário em
  produção**, não só testes.

**Prova de que a parte aplicada não quebrou nada:** rodei o e2e real de login
(`npx playwright test tests/login.spec.ts`) depois de todas as mudanças. O fluxo OIDC
completo (identity-first, usuário→senha na tela hospedada do Keycloak, redirect,
sessão) funcionou de ponta a ponta — chegou no App Shell real, com nav completo e dado
real do Postgres sob RLS (`dl` mostrando "CMCRM Dev" e o resultado do `SELECT 1`). O
teste **falhou** numa asserção não relacionada (esperava `<h1>Visão geral</h1>` na rota
`/app`; a rota hoje redireciona para "Meu Dia", que ganhou o posto de tela-índice numa
fase posterior à que escreveu esse teste — dívida de teste desatualizada, registrada como
item 59, não sintoma de regressão desta fase). Confirmei também que o `admin-cli`
password grant do `master` continua funcionando (token obtido com sucesso) e que o
usuário de dev continua com `requiredActions: []`.

**Recomendação para fechar a parte (b):** duas mudanças, nenhuma delas do escopo desta
fase:
1. Trocar a credencial de superadmin do `master` usada pela API por um **client
   confidencial com service account**, escopado só ao realm `cmcrm` (roles
   `realm-management`: `manage-users`, `view-users`, `manage-organizations` conforme o
   uso real do serviço) — client credentials grant não passa pelo fluxo de
   `requiredActions` de usuário nenhum, porque não é um usuário. Isso também reduz o raio
   de exposição de credencial vazada: hoje é o servidor Keycloak inteiro, com essa
   mudança seria só o realm `cmcrm`. Ver achado novo, item 58.
2. Atualizar `e2e/tests/login.spec.ts` (e qualquer outro spec que loga como
   `DEV_USER_EMAIL`) para lidar com a tela de configuração de OTP quando presente —
   então sim, aplicar `requiredActions: ["CONFIGURE_TOTP"]` no usuário de dev fica seguro.

## 4. Achados novos desta fase

### Item 58 — API usa o superadmin do `master` (servidor inteiro), não um service account escopado ao realm `cmcrm` (Alto)

`KeycloakAdminService` (`apps/api/src/modules/identity/infrastructure/
keycloak-admin.service.ts`) autentica com `KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD`
— a mesma credencial de superadmin usada por `infra/keycloak/scripts/bootstrap-realm.ts`
e por qualquer operador humano administrando o Keycloak inteiro — para operações do dia
a dia do produto (desativar usuário, gerenciar membership de organização). Um vazamento
dessa credencial dá controle total do servidor Keycloak (todos os realms), não só do
`cmcrm`. **Recomendação:** client confidencial dedicado no realm `cmcrm`, service account
com roles `realm-management` mínimas para as operações reais do serviço (grant
`client_credentials`, não `password`), migrando o `KeycloakAdminService` para essa
credencial. Não corrigido nesta fase (é o pré-requisito que também destrava a parte (b)
do item 54).

### Item 59 — `e2e/tests/login.spec.ts` desatualizado, afirma um App Shell que não existe mais (Baixo/informativo)

O teste espera `<h1>Visão geral</h1>` como heading da rota-índice `/app`; a aplicação
redireciona hoje para "Meu Dia" (mudança de fase posterior, doc 14 Fase 6/doc 12, que fez
do Meu Dia o centro de operação). Achado incidental desta fase — descoberto ao provar que
o hardening do Keycloak não quebrou login, não objeto desta fase. Registrado para quem
mexer no e2e em seguida; não bloqueia nada.

## 5. Resumo por severidade

| Severidade | Total (doc 15) | Corrigido nesta fase | Retido (decisão) | Novo |
|---|---|---|---|---|
| Alto | 3 | 2 (53, 55) — 1 parcial (54, só forward-looking) | 1 (54, parte retroativa) | 1 (58) |
| Médio | 1 | 1 (56) | 0 | 0 |
| Baixo/informativo | 1 (57, não tocado) | — | — | 1 (59) |
