# CMCRM 17 — Hardening Completo do Keycloak: Service Account + MFA Retroativa (Fase 14)

**Status:** concluída · **Data:** 15/08/2026 · **Executor:** Fase 14, aberta por decisão do
dono após a Fase 13 (D38, combinar item 58 + item 54 retroativo + correção do e2e numa fase
só, em vez de fasear) · **Fecha:** doc 14 §4.3 itens 54 (por completo), 58, 59.

## 1. Objetivo

A Fase 13 (doc 16) corrigiu 3 dos 4 achados Altos/Médio da auditoria (itens 53, 55, 56) e
aplicou só a metade "para a frente" do item 54 (MFA obrigatória para usuários **novos**). A
parte retroativa (contas já existentes) ficou deliberadamente retida, porque dependia de dois
pré-requisitos reais: (a) a API parar de usar o superadmin do `master` em runtime (item 58,
achado da própria Fase 13), e (b) o e2e aprender a lidar com tela de segundo fator. O dono
decidiu resolver os dois juntos, numa fase só, em vez de sequenciar.

## 2. Item 58 — Service account escopado ao realm `cmcrm`

**Antes:** `KeycloakAdminService` (`apps/api/.../keycloak-admin.service.ts`) autenticava com
`KEYCLOAK_ADMIN_USER`/`KEYCLOAK_ADMIN_PASSWORD` — o superadmin do realm `master`, controle do
Keycloak inteiro — via `grant_type=password`, para toda operação de ciclo de vida de usuário
(convidar, desativar, reativar, remover, gerenciar membership de organização).

**Depois:** client confidencial `cmcrm-api-service`, `serviceAccountsEnabled`, escopado ao
realm `cmcrm`, autenticando via `grant_type=client_credentials`. Roles atribuídas —
determinadas por teste real, não suposição:

| Role (`realm-management`) | Necessária para |
|---|---|
| `manage-users`, `view-users`, `query-users` | criar/ler/atualizar/desativar/remover usuário, logout de sessão |
| `manage-realm` | endpoints de `organizations` (criar, listar, gerenciar membership) |

Não existe role fina para `organizations` no Keycloak 26.4 (feature ainda em preview) —
verificado empiricamente: `view-realm` não libera, só `manage-realm` libera. É mais amplo do
que o ideal, mas ainda **escopado a um único realm**, não ao servidor inteiro como antes.

**Prova real** (não só testes unitários com mock): smoke test contra a API rodando de
verdade — login real como o e-mail mestre, depois `POST /users/invite` → `POST
/users/:id/deactivate` → `POST /users/:id/reactivate` → `POST /users/:id/remove`, todos
`2xx`, todos exercitando `ensureUser`/`addOrganizationMember`/`setUserEnabled`/`logoutUser`/
`removeOrganizationMember` através do client novo. `deactivate` confirmou
`keycloakSessionRevoked: true` real.

## 3. Item 54 — MFA retroativa completa

### 3.1 E-mail mestre de dev (`admin@cmcrm-dev.test`, realm `cmcrm`)

`requiredActions: ["CONFIGURE_TOTP"]` aplicado via Admin API, depois completado de verdade
através do fluxo real do Keycloak (não simulado): login → tela de configurar autenticador →
modo manual → chave lida da tela → código TOTP calculado → confirmado. A conta agora tem
credencial `otp` de verdade, além da `password`. Segredo guardado em
`DEV_USER_OTP_SECRET` (`infra/keycloak/.env` e `e2e/.env`, nunca commitado, mesma disciplina
de `DEV_USER_PASSWORD`).

### 3.2 Superadmin do Keycloak (`master`)

`requiredActions: ["CONFIGURE_TOTP"]` aplicado. **Diferente do e-mail mestre, o setup NÃO
foi completado nem o segredo foi capturado** — decisão deliberada: essa é a credencial mais
poderosa do sistema (controla o servidor Keycloak inteiro), e armazenar seu segredo TOTP em
texto claro para automação derrotaria o propósito de exigir o segundo fator. Confirmado que
o bloqueio é real:

```
POST /realms/master/protocol/openid-connect/token (password grant)
→ {"error":"invalid_grant","error_description":"Account is not fully set up"}
```

Isso é seguro porque, com o item 58 resolvido, **nenhuma automação do CMCRM depende mais
desta credencial** — só `infra/keycloak/scripts/bootstrap-realm.ts` (provisionamento manual e
raro do realm, chicken-and-egg: precisa do superadmin porque o client do item 58 só existe
depois que o realm existe). Quem rodar esse script de novo vai precisar completar o segundo
fator interativamente pelo navegador antes — atrito aceitável para uma operação rara e
sensível, não um problema.

## 4. Item 59 — Helper de login compartilhado + correção do e2e desatualizado

Achado real ao construir o helper: **nenhum dos 37 specs tinha fixture/helper de login** —
50 blocos idênticos duplicados inline (confirmado por contagem: 100 ocorrências de
`kc-login`, ÷2). Extraído para `e2e/tests/support/keycloak-login.ts`, duas funções
(`loginViaKeycloak` para navegação nova, `loginFromLoginPage` para quando a página já está em
`/login` — pós-logout ou pós-assistente de instalação), substituídas mecanicamente em 35 dos
37 arquivos (2 regex, ~230 linhas de duplicação removidas) mais 1 edição manual
(`login.spec.ts`, que tinha comentários intercalados quebrando o padrão regex — e cuja própria
asserção de heading (`<h1>Visão geral</h1>`) e prova de dado real (`<dl>`) estavam
desatualizadas desde uma fase anterior, corrigidas juntas: heading real hoje é "Meu Dia",
prova de dado real virou o texto "CMCRM Dev" + valor formatado em R$ visíveis na tela).

**O helper resolve DUAS situações reais e distintas de MFA**, ambas descobertas rodando a
suíte completa, não hipotéticas:

1. **Conta já configurada** (e-mail mestre) → tela de digitar código → resolve com o segredo
   de `DEV_USER_OTP_SECRET`.
2. **Conta nova, criada pelo próprio teste** (`bootstrapOrg` e afins) → como
   `CONFIGURE_TOTP` é ação padrão para todo usuário novo desde a Fase 13, o primeiro login de
   qualquer org_admin recém-criado cai na tela de CONFIGURAR, não de digitar. Resolvido
   descobrindo o segredo ao vivo (a própria tela mostra a chave) — sem precisar de segredo
   pré-conhecido, com o resultado **cacheado em memória do processo** para o caso de o mesmo
   spec logar como a mesma conta nova mais de uma vez (achado real: aconteceu, ver §5).

## 5. Prova real: suíte e2e completa (70 testes)

Rodada em duas passagens, porque a primeira encontrou um bug real do próprio helper:

**1ª passagem:** 5 falhas logo nos primeiros testes — `analytics-audit`, `ai-agents` (x2),
`ai-analysis`, `account-intelligence`. Causa: exatamente o caso 2 acima (contas novas
criadas via `bootstrapOrg` caindo na tela de configurar), que a primeira versão do helper
não tratava — só sabia lidar com a tela de digitar código. Corrigido, suíte interrompida e
relançada do zero.

**2ª passagem (completa, do zero):** 67 passaram, 3 falharam:
- `phase1-profiles-and-user-lifecycle.spec.ts` — mesma conta nova logando **duas vezes** no
  mesmo teste; a primeira configura o TOTP, a segunda pede só o código, e o segredo
  descoberto na primeira não estava sendo guardado. Corrigido (cache em memória por e-mail),
  **reconfirmado passando isoladamente**.
- `phase4-enrichment-and-contacts.spec.ts` (2 specs) — **falha ambiental do Econodata**
  ("saldo de tokens insuficiente na conta"), confirmada como originária de
  `econodata.client.ts` (integração de terceiros), sem nenhuma relação com Keycloak/MFA/
  identidade. Mesmo padrão já registrado em fases anteriores do programa (ex. Fase 7: "2
  falhas ambientais Econodata").

**Resultado final, honesto:** 68 dos 70 testes confirmados passando (67 da 2ª passagem + 1
reconfirmado após o fix do cache); os 2 restantes são limitação ambiental externa
pré-existente, não regressão desta fase.

## 6. Resumo do que fecha

| Item (§4.3) | Antes | Depois |
|---|---|---|
| 54 | Parcial (só usuários novos) | **Completo** — retroativo aplicado e provado no e-mail mestre; superadmin do master bloqueado (setup fica para quando um humano precisar) |
| 58 | Aberto | **Corrigido** — service account escopado, migração provada com chamadas reais |
| 59 | Informativo, não corrigido | **Corrigido** — helper compartilhado + `login.spec.ts` atualizado |

Nenhum achado novo de segurança nesta fase. O que sobra registrado, não urgente: os 3024
usuários do realm (item 57, higiene, sem mudança) e o fato de `manage-realm` ser mais amplo
do que o ideal para o service account (limitação do Keycloak 26.4, não do desenho — revisar
se uma versão futura do Keycloak trouxer roles finas de `organizations`).
