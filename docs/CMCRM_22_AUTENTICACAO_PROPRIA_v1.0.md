# 22 — A autenticação volta para dentro do CMCRM (F4)

**Fase 4 do programa do doc 17 do CMSaaS** (`docs/cdc/17-autenticacao-volta-para-os-produtos.md`),
executada em 01/09/2026. Decisão do dono de 31/08: sai o Keycloak compartilhado; cada produto
volta a gerenciar os próprios usuários.

O PreSales (F1) e o CMSaaS (F2) reverteram código que existia no git. O CMCRM não tinha o que
reverter: nasceu com Keycloak, no commit `Gate F, Fase 0`. Aqui foi construção.

---

## 1. O caminho do token até a RLS, como ele estava antes desta fase

Escrito antes de mudar qualquer coisa, porque o risco desta fase nunca foi o login — foi a
autorização. Trocar a origem das claims sem entender este caminho é como um tenant enxergar o dado
de outro.

```
navegador                        API                                   Postgres
─────────                        ───                                   ────────
oidc-client-ts (PKCE)
  └─ redirect → Keycloak
       tela hospedada do realm
  ←─ code → /callback
  └─ troca por access token (RS256)

Authorization: Bearer <jwt>  ──▶  JwtAuthGuard
                                   ├─ KeycloakJwtService.verify()
                                   │    jose + createRemoteJWKSet(KEYCLOAK_BASE_URL)
                                   │    issuer ∈ KEYCLOAK_ISSUER_URLS, aud, RS256
                                   ├─ extractOrganizationId(claims.org_id)   ← 1 elemento
                                   ├─ SELECT users WHERE email = claims.email  (withTenant)
                                   │    └─ status inativo/removido → 401
                                   └─ request.tenantContext = {
                                        organizationId,           ← do token
                                        userId: claims.sub,       ← id do REALM
                                        actorUserId: users.id,    ← resolvido por e-mail
                                        requestId, traceId }
                                          │
                        controllers ◀──────┘
                          @TenantCtx / @AuthClaims / @ViewerEmail
                                          │
                                   withTenant(db, ctx, fn)
                                     set_config('app.current_org_id',  organizationId, true)
                                     set_config('app.current_user_id', userId,         true)
                                     set_config('app.current_actor_user_id', actorUserId, true)
                                          │
                                          ▼
                                    RLS de cada tabela:
                                      organization_id = current_org_id()
                                      (force row level security)
```

Os guards de autorização penduram-se no mesmo `request`:

| Guard | O que lê | De onde |
|---|---|---|
| `OrgAdminGuard` | `users.role = 'org_admin'` | e-mail do token → `users` sob `withTenant` |
| `assertCapability` (5 guards) | `permission_profiles.capabilities` | e-mail do token → join sob `withTenant` |
| `PlatformOperatorGuard` | `realm_access.roles` | **só do token** — é o direito que atravessa organizações |

**Três achados que decidiram o desenho da F4:**

1. **`claims.sub` não era `users.id`.** Espaços de UUID diferentes, sem FK. Daí meia dúzia de
   serviços re-resolverem a pessoa por e-mail, e o comentário "`tenantContext.userId` é o sub do
   Keycloak" repetido em sete arquivos.
2. **`realm_access.roles` não podia virar coluna de `users`.** `users` é por organização; um
   direito que vale para a instalação inteira morando numa tabela recortada por tenant seria uma
   linha por organização dizendo a mesma coisa, livres para divergir.
3. **`current_user_id()` existe (migration 0001) mas nenhuma policy o usa.** Conferido antes de
   mudar o significado de `sub` — é o que tornou a mudança segura.

---

## 2. O que mudou, em uma frase por peça

| Peça | Antes | Depois |
|---|---|---|
| Emissão do token | Keycloak, RS256, JWKS remoto | `SessionTokenService`, HS256, `AUTH_JWT_SECRET` |
| `claims.sub` | id do realm | **`users.id`** — os dois espaços viraram um |
| `org_id`, `email`, `realm_access` | do realm | do Postgres — **mesmo formato, mesmo significado** |
| Papel de plataforma | papel de realm | tabela global `platform_operators` |
| Sessão longa | refresh do OIDC | `user_sessions`, rotativo, com detecção de reuso |
| Login | tela hospedada do realm | `/login`, dentro do produto |
| Troca de senha | required action do realm | `/senha`, uma tela para os três motivos |
| Convite | conta no realm, senha temporária | linha em `users`, `must_change_password` |
| Desativar/remover | desabilitar/apagar no realm | revogar sessões / apagar credencial |
| Recuperação | — | administrativa (`POST /users/:id/redefinir-senha`) |

**O contrato das claims não mudou.** É por isso que `org-admin.guard.ts`,
`platform-operator.guard.ts`, `capability.ts` e `viewer-email.decorator.ts` só tiveram o caminho de
`import` do TIPO alterado — nenhuma linha de lógica.

---

## 3. As decisões que não se deduzem do código

**Um gate só.** `AuthService.precisaTrocarSenha()` responde por `must_change_password` E por senha
vencida pela validade da política. Chamado no `JwtAuthGuard` (toda requisição), na resposta do
login e na do refresh. `GET /session` — o `GET /me` daqui — passa pelo guard, então não existe o
"segundo caminho fora do middleware" que ficou sem gate no PreSales até a F1 e no CMSaaS até a F2.
Procurar o equivalente antes de inventar um segundo foi o item 5 do prompt; o equivalente é o guard.

**Duas rotas escapam do gate, e só duas:** `POST /auth/change-password` e
`GET /auth/password-policy`, sob `SessaoPendenteGuard` — o mesmo caminho do `JwtAuthGuard` com a
última pergunta suspensa. Sem elas, quem cai na troca obrigatória fica trancado do lado de fora com
um formulário que não sabe o que pedir nem consegue submeter. Um guard nomeado em duas rotas, e não
um decorator que DESLIGA a verificação — porque decorator assim se esquece ligado.

**`withAuth()` e a policy `users_select_auth`.** O login recebe e-mail e senha e não sabe a
organização: descobri-la É o trabalho. Mesmo idioma já provado nesta base para "não há UM tenant
ainda" (`withScheduler` + `*_select_scheduler`, migration 0005): GUC transaction-local mais uma
policy permissiva **só de SELECT**. Abre o mesmo risco de CMCRM-P3-005 e ganha o mesmo controle:
dois call sites nominais e `test/unit/with-auth-allowlist.spec.ts` quebrando a CI se aparecer um
terceiro.

**Duas contas com o mesmo e-mail.** O modelo permite (unicidade é `organization_id + email`). O
login compara a senha contra todas as candidatas e só passa se exatamente UMA bater; se duas
baterem, recusa e registra o motivo no log. Escolher uma seria decidir por conta própria em qual
organização a pessoa entrou. O convite continua recusando e-mail de outra organização — antes
porque o token carregaria dois `org_id`, agora porque o login ficaria ambíguo.

**`user_sessions` não tem RLS.** É a linha da sessão que ESTABELECE o tenant do refresh; uma policy
por `current_org_id()` devolveria zero linhas em toda renovação, e fazer o cliente informar a
organização deixaria o chamador escolher o próprio recorte. O que substitui a policy: consulta
sempre pelo hash do token, e `organization_id`/`user_id` da linha são a FONTE do contexto, nunca um
parâmetro da requisição.

**Rotação com detecção de reuso.** Cada renovação queima o refresh token. Um token já rotacionado
reapresentado derruba todas as sessões daquele usuário — sem isso, um refresh vazado vale para
sempre, porque é o próprio uso que o renova. É por isso que `auth/sessao.ts` no front deduplica
renovações concorrentes: várias chamadas simultâneas apresentariam o mesmo token queimado e o
servidor, com razão, derrubaria a sessão inteira.

**A política atravessou a fronteira como pacote.** `packages/password-policy` guarda o que era
`password-policy.core.ts`, sem uma vírgula de mudança de semântica. O motivo é o item 6 do prompt:
o formulário mostra os requisitos enquanto se digita **com a mesma função que a rota usa para
recusar** (`requisitosDaPolitica`). O Vite serve `apps/web` como raiz e não alcança `apps/api`; uma
cópia no front seria a primeira a divergir. O arquivo antigo virou re-export, então nenhum
importador da F3 mudou.

**O selo "Em vigor parcialmente" saiu.** Era honesto enquanto histórico e validade eram gravados e
não aplicados. Agora os sete campos valem, e um aviso que ficou verdadeiro pela metade é pior do
que nenhum.

**Cache de 30s na política.** `lerPolitica()` passou a entrar no caminho de toda requisição
autenticada (é o gate perguntando se a senha venceu). O cache mora no dono da leitura E da
gravação, e a gravação o limpa — um cache no consumidor nunca saberia que o administrador mudou de
ideia. Mesmo TTL e mesmo motivo do `politicaDeSenhaRepo.ts` do PreSales.

**`senhaTemporaria` não mudou uma linha.** Mudou o destino: era credencial temporária no realm,
agora é `definirSenha(..., { exigirTrocaDepois: true })`. Era o item 3 do prompt.

---

## 4. Pendências explícitas — o que esta fase NÃO entregou, e por quê

### 4.1 MFA

**Não entregue.** O prompt dava a válvula ("se o custo não couber, registre como pendência
explícita em vez de entregar pela metade"), e o custo não coube junto de 48 arquivos de
substituição de identidade.

O que ele exigiria, para quem for fazer: segredo TOTP por usuário (cifrado, `integrations-security`
já tem o utilitário), tela de cadastro com QR, um segundo passo entre o login e a emissão do token
(o access token não pode ser emitido antes do segundo fator), códigos de recuperação de uso único,
e o cuidado que a F1 do PreSales registrou — **religar MFA sem o segredo tranca a conta para fora**.

### 4.2 "Esqueci minha senha" por e-mail

**Não entregue, e não por falta de tempo.** Foi medido: **o CMCRM não tem remetente de e-mail de
sistema.** Toda saída de e-mail deste produto usa a conexão PESSOAL de um usuário
(`communications.service.ts` envia por `connection.username`; as integrações são por pessoa). Um
auto-serviço teria três finais possíveis, e nenhum é aceitável:

- mandar o link pela caixa de outra pessoa — assinar em nome dela;
- gravar um token que nunca é entregue — a metade que o prompt manda não entregar;
- mostrar o link na tela de quem pediu — dispensar a senha.

O quarto caminho (um SMTP de instalação) é configuração de ambiente que o produto ainda não
pergunta a ninguém — e assumir um valor foi exatamente o que derrubou o PreSales Demo em 31/08.

**O que foi entregue no lugar, e cobre o caso todo dia:** `POST /users/:id/redefinir-senha`
(org_admin) gera uma temporária com troca obrigatória e derruba as sessões da pessoa. Botão
"Redefinir senha" em Administração › Usuários. Para o próprio administrador master, que não tem a
quem recorrer, `apps/api/scripts/f4-senha-do-master.ts` roda no servidor.

**Quando o SMTP de instalação existir**, o auto-serviço é meia hora de trabalho: tabela
`password_reset_tokens` (hash do token, uso único, validade curta), `POST /auth/forgot-password`
respondendo 202 sempre (nunca revelar se o e-mail existe) e `POST /auth/reset-password`.

### 4.3 Tokens em `sessionStorage`, e não em cookie `HttpOnly`

Mantido onde o `oidc-client-ts` já os guardava. Não é a escolha mais forte — um cookie `HttpOnly`
estaria fora do alcance de XSS —, mas trocar o armazenamento no mesmo passo em que se troca o
mecanismo inteiro misturaria duas mudanças com riscos diferentes.

Para quem for fazer: exige CSRF em toda escrita (o cookie viaja sozinho) e resolver os dois canais
SSE, que hoje mandam `Authorization` à mão via `fetch` porque `EventSource` não aceita header.

### 4.4 Rate-limit de login e refresh no banco (CRM-D, 07/12/2026)

Os limites de `POST /auth/login` e `POST /auth/refresh` saíram da memória do processo e vivem na
tabela `rate_limit_counters` (migration 0145), com `INSERT ... ON CONFLICT DO UPDATE` atômico,
compartilhada entre réplicas. Decisão do dono (06/12/2026): 5 FALHAS por conta e 20 por IP em 15
min; a tentativa seguinte recebe 429 com `Retry-After`, mesmo com a senha certa, até a janela
vencer (sem bloqueio permanente). A conta é o hash do e-mail digitado, exista ou não: a resposta é
a mesma, sem enumerar usuário. Senha certa zera a conta, não o IP. O teto por minuto em memória
(20 por IP, 10 por e-mail) fica só como freio de rajada. No refresh: 5 por minuto por token e 120
por IP (era 30). Código: `auth/rate-limit-counters.service.ts`, `login-rate-limit.guard.ts`,
`refresh-rate-limit.guard.ts`.

### 4.5 A suíte de testes

Por decisão do dono, **nenhuma fase de F1 a F5 roda teste** — a verificação inteira é a F6. Esta
fase adaptou o que é ponto único e deixou o resto para lá:

- **adaptado**: `e2e/tests/helpers/login.ts` (36 specs importam dele) — os nomes antigos continuam
  exportados como apelido, para a F6 migrar enquanto roda a suíte; `apps/api/test/setup.ts`, onde
  as sete variáveis `KEYCLOAK_*` deram lugar a `AUTH_JWT_SECRET`;
- **não adaptado**: specs que descrevem a tela do Keycloak por conta própria (`login.spec.ts` e as
  que falam de `#kc-login`), e os testes de integração que sobrescrevem `JwtAuthGuard`.

---

## 5. O que a F5 encontra pronto

O Keycloak **não foi desmontado** — é a F5, e ela vale para os três produtos de uma vez. O que já
está feito do lado do CMCRM:

- nenhum código de `apps/api/src` ou `apps/web/src` lê variável `KEYCLOAK_*`. As sete continuam no
  `.env` e no `.env.example`, marcadas como não lidas;
- `KeycloakJwtService`, `KeycloakAdminService`, `keycloak-jwt.service.spec.ts`, `auth/oidc.ts`,
  `CallbackPage.tsx` e `routes/callback.tsx` foram APAGADOS, não desligados — um arquivo parado que
  lê variáveis removidas quebra o typecheck no instante em que alguém voltar a importá-lo (a lição
  que a F2 registrou no CMSaaS);
- `oidc-client-ts` saiu do `package.json` do front;
- `infra/keycloak/` está intacto, e `vite.config.ts` continua derivando a CSP de
  `VITE_KEYCLOAK_URL` **de propósito** — assim ela fica estrita sozinha quando a F5 remover a
  variável, sem exigir um segundo deploy sincronizado. Mesma decisão que a F2 tomou no CMSaaS.

O que a F5 ainda tem de fazer aqui: remover as sete variáveis, tirar as origens do Keycloak da CSP,
apontar o check `auth` do readiness para a autenticação própria (**não removê-lo** — foi a falta
dele que deixou uma atualização quebrada passar como sucesso em 31/08), e, com autorização
explícita e por último, desligar o container e apagar o realm.

---

## 6. Arquivos

**Novos** — `packages/password-policy/` (o core, movido); `packages/db/migrations/0084_f4_autenticacao_propria.ts`;
`apps/api/src/modules/auth/` (8 arquivos: service, controller, module, `session-token.service`,
`password-hash`, `token-claims`, `sessao-pendente.guard`, `login-rate-limit.guard`, mais o DTO);
`apps/api/scripts/f4-senha-do-master.ts`; `apps/api/test/unit/with-auth-allowlist.spec.ts`;
`apps/web/src/auth/sessao.ts`; `apps/web/src/api/auth.ts`; `apps/web/src/pages/TrocaDeSenhaPage.tsx`;
`apps/web/src/pages/RequisitosDeSenha.tsx`; `apps/web/src/routes/senha.tsx`.

**Apagados** — `keycloak-jwt.service.ts` (+ spec), `keycloak-admin.service.ts`,
`apps/web/src/auth/oidc.ts`, `CallbackPage.tsx`, `routes/callback.tsx`.

**Alterados** — `jwt-auth.guard.ts`, `identity.module.ts`, `identity.controller.ts`,
`users-teams.service.ts`, `users.controller.ts`, `organizations.service.ts`,
`password-policy.service.ts` (cache), `password-policy.core.ts` (re-export), `app.module.ts`,
`packages/db/src/{tenant-context,types,index}.ts`, `apps/web/src/{router.ts,api/client.ts,api/users-teams.ts,pages/LoginPage.tsx,pages/admin/*}`,
`e2e/tests/helpers/login.ts`, `apps/api/test/setup.ts`, os quatro `package.json` e o `.env.example`.
