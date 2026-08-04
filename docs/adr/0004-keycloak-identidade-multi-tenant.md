# ADR 0004 — Keycloak como identidade, SSO, MFA e fronteira de tenant

**Status:** aceito
**Data:** 04 de agosto de 2026
**Spike:** Gate E, Spike 3 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 1 — Fundação) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22 (chamado "Spike 04" no doc 06; a numeração dos dois documentos não bate, ver nota do doc 09 §3). Modelo de responsabilidade já fechado em doc 06 §10 ("Keycloak autentica, o CMCRM autoriza") — este spike prova a metade de autenticação e a fronteira de tenant que a RLS do Spike 2 (ADR 0002) consome, não reabre a divisão de responsabilidade em si.

---

## 1. Contexto

Segundo spike do Grupo 1 — Fundação a fechar (depois do Spike 2/PostgreSQL+RLS, ADR 0002; em paralelo com o Spike 4/Temporal, ADR 0003). Sem identidade e sem uma fronteira de tenant alimentada por prova criptográfica real, nenhuma integração ou agente de IA dos grupos seguintes pode ser autorizado corretamente — é a peça que faltava para o Grupo 2 (Núcleo de IA) começar.

O doc 06 §7.6 já exige que `organization_id` nunca venha de um valor confiado sem prova ("service account sem confiar em tenant recebido do body"). O Spike 2 implementou o lado Postgres dessa regra (RLS + `withTenant()`); este spike prova o outro lado: de onde vem, de forma verificável, o `organization_id` que `withTenant()` recebe.

Protótipo técnico em `prototype/packages/spike-03-keycloak` (README lá aponta de volta para este ADR). Ambiente: Keycloak 26.4.7 real, Postgres 17 dedicado ao Keycloak (nunca o Postgres do Spike 2 nem o `twenty-db-1` do TwentyCRM de referência já rodando em `cmcrm-dev-01`), OpenLDAP 1.5.0 real — três containers isolados (`docker-compose.yml`, rede `cmcrm_spike03`, portas `127.0.0.1:8180`/`3890`), não simulados, não em memória.

## 2. Critérios avaliados (doc 06 §22, Spike 04)

OIDC; MFA; organização; SAML; LDAP; cenário dedicado (on-premise) e SaaS (multi-tenant); logout; token (emissão, validação, expiração, revogação); acesso de suporte.

## 3. Investigação técnica realizada

### 3.1 Topologia de tenant e o claim `org_id` — o critério central deste spike

**Decisão de modelo:** um realm por ambiente/instância (aqui, `cmcrm-spike03`), tenants CMCRM modelados como **Keycloak Organizations** (feature GA na 26, habilitada via `--features=organization`) dentro desse realm — não um realm por tenant. Cada Organization tem `alias` deliberadamente igual ao `organizations.id` (UUID) do Spike 2 — não é o id interno que o Keycloak gera para a Organization (esse também existe e é diferente; ver §3.1.1). Essa igualdade proposital é o que torna a ponte com a RLS direta, sem tabela de mapeamento extra: o alias literalmente **é** a chave de tenant do CMCRM.

Provisionamento como código, não manual: `scripts/bootstrap-realm.ts` cria o realm, o client confidencial `cmcrm-app` (`directAccessGrantsEnabled` + `standardFlowEnabled`), o client-scope `organization` (auto-criado pela feature) como scope padrão do client, e um protocol mapper dedicado (`oidc-organization-membership-mapper`, `claim.name=org_id`) — reproduz exatamente a investigação feita manualmente contra a Admin REST API. Rodar o script duas vezes seguidas não duplica nada nem falha (idempotência provada, não assumida — ver §3.1.2).

**Forma real do claim, confirmada empiricamente, não suposta:** decodificando um access token real emitido para `admin@acme.test` (membro da Organization cujo alias é `882e72f5-7528-4c97-bc8d-e0d032d738cd`, o UUID real de `organizations.id` para o tenant `acme` no Spike 2):

```json
{
  "org_id": ["882e72f5-7528-4c97-bc8d-e0d032d738cd"],
  "organization": ["882e72f5-7528-4c97-bc8d-e0d032d738cd"]
}
```

A hipótese inicial (baseada na documentação do Keycloak) era um objeto `{"<alias>": {...atributos}}` por vínculo de membership — o valor real é um **array de strings** (um alias por Organization da qual o usuário é membro). `src/jwt-verify.ts` (`extractOrganizationId`) reflete a forma real: exige exatamente um elemento (CMCRM ainda não modela multi-org por usuário) e falha explicitamente se o array estiver vazio ou tiver mais de um.

#### 3.1.1 Prova de ponta a ponta: token real → `withTenant()` → RLS do Spike 2

`src/tenant-bridge.ts` (`tenantContextFromAccessToken`) é o código que este spike existe para provar:

1. Verifica a assinatura RS256 do access token contra o JWKS real do realm (`jose`, `createRemoteJWKSet` — cacheia e resolve `kid` automaticamente, inclusive rotação de chave), com `issuer`/`audience` conferidos.
2. Só depois de a assinatura ser válida, extrai `org_id[0]`.
3. Devolve um `TenantContext` (`{ organizationId, userId: claims.sub }`) — o mesmo tipo que `withTenant()` do Spike 2 já esperava, sem nenhuma adaptação no código do Spike 2.

`test/org-claim-tenant-rls.test.ts` prova com dados reais (Postgres do Spike 2, mesmo `APP_DATABASE_URL`, role `cmcrm_app` sem bypass de RLS):

- o `org_id` extraído do token bate exatamente com `organizations.id` do tenant `acme` no Postgres — não um valor fixo no teste;
- `withTenant()` com esse contexto só devolve empresas de `acme` ("Acme Robótica Industrial", "Acme Logística e Transporte") e **nunca** as de `cafe-bom-dia` ("Café Bom Dia Atacado", "Padaria São José"), mesmo sem filtro explícito na query — a RLS do Spike 2 é quem garante isso, este spike só prova que o `organization_id` que chega até ela é legítimo;
- um token com assinatura adulterada (`payload` real + assinatura trocada) nunca chega a montar um `TenantContext` — a verificação de JWKS falha antes de qualquer leitura de claim.

#### 3.1.2 Achado real: `?type=` do endpoint `/components` precisa de `?parent=` junto

Descoberto ao tornar `bootstrap-realm.ts`/`bootstrap-ldap.ts` idempotentes: `GET /admin/realms/{realm}/organizations?search={alias}` não casa contra `alias` (só nome/domínio) — corrigido para listar tudo e filtrar no cliente (`findOrganizationByAlias`, `src/keycloak-admin.ts`). Achado maior e mais sério, descrito em §3.4.1: o mesmo padrão de bug afeta `/components?type=...`.

### 3.2 OIDC (emissão e validação de token)

`src/oidc-client.ts` implementa os fluxos via `fetch` nativo (Node 24), sem SDK: Direct Access Grant (`passwordGrant`), Authorization Code (`authorizationCodeGrant`), refresh, `end_session`, `/revoke` (RFC 7009), `/introspect`, `/userinfo`.

`src/jwt-verify.ts` valida assinatura real (não é um decode sem verificar) via JWKS do realm. `test/jwt-verification.test.ts` prova: claims `iss`/`preferred_username` corretas num token real; assinatura adulterada rejeitada (`jose` lança); audience incorreta rejeitada. `test/oidc-login-mfa.test.ts` e `test/org-claim-tenant-rls.test.ts` cobrem os fluxos de emissão com e sem MFA.

### 3.3 MFA (TOTP)

**Restrição real do produto, não deste spike:** a Admin REST API do Keycloak não tem endpoint para injetar um segredo TOTP direto — só existe via o fluxo de navegador (tela `CONFIGURE_TOTP`), que gera o segredo no servidor e o expõe uma única vez na página. `src/browser-flow.ts` simula esse navegador via `fetch` (cookie jar manual, parsing de HTML por regex — não é um framework de teste E2E, é o suficiente para este fluxo específico): login por etapas (`identity-first`: usuário → senha → OTP), extrai o `totpSecret` real da página quando o Keycloak pede `CONFIGURE_TOTP`, calcula o código e completa o enrollment sozinho.

**Achado real (RFC 6238, `src/totp.ts`):** o campo `totpSecret` da página de setup é a string bruta usada **diretamente** como chave HMAC (`secret.getBytes()` no Keycloak) — **não é Base32**, apesar de conter apenas caracteres alfanuméricos por acaso na maioria das gerações. A prova: a "chave manual" mostrada ao usuário (`Base32(secret bytes)`, para apps autenticadores) decodifica de volta exatamente para os bytes do `totpSecret` bruto — confirmado byte a byte contra um secret real gerado (`F9iz9vw8NoGBt06iSquH` → manual key `IY4W S6RZ OZ3T QTTP I5BH IMBW NFJX C5KI`, decodificação bate). Implementação própria de TOTP (sem dependência externa) validada contra o vetor de teste oficial do RFC 6238 antes de usar contra o Keycloak real.

**Prova comportamental de MFA obrigatório** (`test/oidc-login-mfa.test.ts`, contra o realm real):

- login só com senha, usuário com TOTP configurado → `401 invalid_grant`;
- código TOTP incorreto (`000000`) → `401`;
- senha + código TOTP real (calculado do secret provisionado) → `200`, token real;
- reenvio do **mesmo** código já usado → `401` (`otpPolicyCodeReusable=false` do realm, comportamento correto, não um bug).

**Achado real de teste, não de produto:** TOTP é determinístico por janela de 30s. Uma suíte inteira rodando em poucos segundos gera o **mesmo** código em chamadas independentes de arquivos de teste diferentes — que o Keycloak rejeitaria como reuso. Corrigido com um contador de step monotônico em disco (`test/setup.ts`, arquivo `.totp-step-counter`, gitignored) que desloca cada chamada para um step de 30s à frente do anterior, e `otpPolicyLookAheadWindow=30` no realm (só neste realm de teste — é uma folga de conveniência de teste, não uma recomendação de segurança para o realm de produção do Gate F, onde o padrão do Keycloak, 1, deve ser mantido).

### 3.4 LDAP (federação real)

`scripts/bootstrap-ldap.ts` cria `ou=people`/`uid=ldap-test` num OpenLDAP real via `ldapadd`/`ldapmodify` (mesmos binários que um AD/LDAP corporativo ofereceria) e configura o Keycloak como User Storage Provider `LDAP`, `editMode: READ_ONLY` — Keycloak nunca guarda a senha desse usuário, delega o bind ao LDAP a cada login.

**Três achados reais, todos só aparecem em runtime, nenhum no retorno da própria chamada de criação:**

1. **`parentId` do componente precisa ser o `id` interno do realm (UUID gerado pelo Keycloak), não o `realm` (nome).** A Admin REST aceita e até lista de volta um componente criado com `parentId=<nome>` sem erro nenhum — mas o provider fica órfão: nunca é consultado no login nem no sync, **sem nenhuma linha de log**, nem reiniciando o Keycloak com `KC_LOG_LEVEL=DEBUG` para `org.keycloak.storage`/`org.keycloak.storage.ldap`. Só foi possível diagnosticar comparando o `realmId` de um evento de login real (`8ea231f5-...`) com o `parentId` armazenado no componente (`cmcrm-spike03`, o nome) — eram diferentes.
2. **`userObjectClasses` com mais de uma classe gera um filtro LDAP que exige as duas literalmente presentes na entrada.** A hierarquia `inetOrgPerson` ⊃ `organizationalPerson` ⊃ `person` ⊃ `top` **não é implícita** no atributo `objectClass` armazenado pelo OpenLDAP — o LDIF precisa listar a cadeia inteira explicitamente, senão a busca do Keycloak (`(&(objectClass=inetOrgPerson)(objectClass=organizationalPerson)(uid=...))`) não bate com nenhuma entrada.
3. **Bug de quoting numa chamada manual de curl** (não no script TypeScript final) fez o `bindCredential` ser omitido do JSON de criação do componente — o Keycloak aceitou a criação (201) sem reclamar de credencial ausente, e só falhou depois, em runtime, com `javax.naming.OperationNotSupportedException: unauthenticated bind (DN with no password) disallowed` (LDAP error code 53). Diagnosticado comparando o `config.bindCredential` devolvido pela Admin API (ausente) contra o que deveria ter sido enviado.

Achado adicional, reaproveitando o padrão do §3.1.2: `GET /admin/realms/{realm}/components?type=...` sozinho devolve lista vazia mesmo com componentes do tipo pedido existindo — só filtra de verdade combinado com `?parent=<id do realm>`.

**Prova funcional** (`test/ldap-federation.test.ts`): login de `ldap-test` com a senha real cadastrada **só no LDAP** → `200`, token real; senha errada → `401` (prova que a validação é real, não um bypass do `editMode READ_ONLY`). Sync completo (`triggerFullSync`) também provado, após os três achados acima corrigidos: `{"added":0,"updated":1,"removed":0,"failed":0}`.

### 3.5 SAML

`scripts/bootstrap-realm.ts` cria um client SAML (`cmcrm-saml-sp`). `test/saml-descriptor.test.ts` confirma que o realm serve um IdP metadata SAML 2.0 real e assinado (`entityID` correto, `<md:IDPSSODescriptor>`, `<ds:X509Certificate>` presente, `WantAuthnRequestsSigned="true"` — não um metadata de exemplo com assinatura opcional).

**Escopo explicitamente limitado, não um gap escondido:** o doc 01/06 não define hoje nenhum SP consumidor real de SAML para o CMCRM (diferente de LDAP, que tem um critério claro de "federação corporativa"). A prova aqui é de capacidade de protocolo (o IdP funciona, assina, serve metadata válido), não de uma integração ponta a ponta com um SP específico — isso fica para quando (se) um cliente enterprise concreto exigir SAML, o que o doc 06 §10.1 antecipa como possível mas não obrigatório hoje. O endpoint de descriptor **por client** (`/protocol/saml/clients/{clientId}/descriptor`) devolve `404` nesta versão/config — não é usado por nenhum SP real ainda, então não bloqueia a decisão.

### 3.6 Cenário dedicado (on-premise) vs. SaaS (multi-tenant) — doc 06 §10.1

**Decisão:**

- **SaaS (multi-tenant):** um realm compartilhado, tenants como Keycloak Organizations (§3.1) — é o modelo provado neste spike.
- **Dedicado (on-premise):** uma instância Keycloak inteira por cliente (realm próprio, banco próprio), não um realm adicional dentro da instância compartilhada — isolamento de infraestrutura completo, não só lógico, o que corresponde ao nível de garantia que um cliente dedicado normalmente exige.

**Achado real que molda como reproduzir qualquer uma das duas topologias:** `scripts/export-realm.ts` chama `POST /admin/realms/{realm}/partial-export` (endpoint real de export do Keycloak, não um dump de exemplo) — o JSON resultante **não inclui Organizations** (`organizations: []` no export, confirmado mesmo com as duas Organizations reais deste spike existindo no realm; `clients`/`roles` exportam normalmente, 8 clients). Isso significa que o export nativo do Keycloak, sozinho, **não é** o artefato de reprodutibilidade — nem para reerguer o realm SaaS depois de um desastre, nem para provisionar uma instância dedicada a partir do mesmo ponto de partida. `scripts/bootstrap-realm.ts` (idempotente, ver §3.1.2/§3.7) é quem carrega essa responsabilidade de fato: mesmo script, dois alvos — apontado para uma instância compartilhada, produz o modelo SaaS completo (múltiplas Organizations); apontado para uma instância Keycloak dedicada nova, produz o modelo dedicado (adaptação trivial: uma Organization só, ou nenhuma, usando o realm inteiro como fronteira de tenant único).

### 3.7 Ciclo de vida do token (emissão, validação, expiração, revogação) e logout

`test/token-lifecycle.test.ts`, três provas reais contra o Keycloak (não simuladas):

- **Expiração real:** client `cmcrm-app` com override de `access.token.lifespan=6` (segundos) só para viabilizar o teste em tempo hábil — token introspectado (`/introspect`) mostra `active:true` logo após emissão, e `active:false` depois de esperar `expires_in + 2` segundos de verdade (sleep real, não mock de relógio).
- **Logout (RP-initiated, `/logout`):** refresh token válido antes; depois de `endSession()`, o mesmo refresh token (já rotacionado por um refresh anterior, para provar que a rotação não é o que invalida) falha com `400` em qualquer tentativa de novo refresh.
- **Revogação explícita (`/revoke`, RFC 7009):** revogar o refresh token diretamente também invalida a sessão — refresh subsequente falha com `400`.

**Achado real sobre a própria ferramenta de bootstrap:** a primeira versão de `AdminClient.ensureRealm`/`ensureClient` (`src/keycloak-admin.ts`) só checava existência e retornava — um campo adicionado depois (como o override de `access.token.lifespan`) nunca era aplicado a um realm/client já existente em uma rodada anterior, silenciosamente. Corrigido para reaplicar via `PUT` (merge sobre a representação atual) mesmo quando o recurso já existe — "ensure" agora garante o estado, não só a existência.

### 3.8 Acesso de suporte (impersonation)

`support-agent` é um usuário comum do realm, **sem** role de admin do realm — só tem as roles do client `realm-management`: `impersonation`, `view-users`, `query-groups`, `query-users` (confirmado decodificando o próprio token dele: `resource_access["realm-management"].roles` não contém `realm-admin` nem `manage-users`). Com o próprio access token desse usuário (não um token de `admin-cli`), `POST /admin/realms/{realm}/users/{id}/impersonation` devolve `200` e assume a sessão do usuário-alvo (`{"sameRealm":true,"redirect":"...account"}`).

**Achado real sobre onde a auditoria fica:** a ação **não** aparece em `/admin/realms/{realm}/admin-events` (que só cobre operações CRUD feitas via Admin REST, como criar/editar um usuário — confirmado comparando os dois endpoints lado a lado após a mesma sequência de ações). Aparece em `/admin/realms/{realm}/events?type=IMPERSONATE` (o endpoint de eventos de **usuário**, não de admin), com o `userId` do alvo impersonado — quem for implementar auditoria de acesso de suporte no Gate F precisa consultar os dois endpoints, não só um. `test/support-access.test.ts` prova as duas pontas: a impersonation em si e o registro do evento correto.

## 4. Decisão

**Adotar Keycloak como identidade/SSO/MFA do CMCRM (confirma a baseline do doc 06 §10), com os seguintes padrões daqui para o Gate F:**

1. **Um realm por ambiente/instância** (nunca um realm por tenant): tenants CMCRM são **Keycloak Organizations**, com `alias` sempre igual ao `organizations.id` (UUID) do banco — nunca gerar/aceitar um id de Organization diferente do id de negócio. Padrão a copiar tal qual, não reinventar.
2. **Fronteira de tenant só a partir de um token verificado:** todo `organization_id` que alimenta `withTenant()` (Spike 2) precisa vir de `claims.org_id[0]` de um access token com assinatura validada contra o JWKS real (`jose`/`createRemoteJWKSet`) — nunca de parâmetro de URL, header não assinado ou corpo de requisição. Isto é a regra do doc 06 §7.6 aplicada de ponta a ponta, provada rodando (§3.1.1).
3. **MFA (TOTP) obrigatório por política de usuário**, provisionado via o fluxo de navegador do Keycloak (não há atalho de Admin REST — restrição real do produto). RFC 6238 é implementação padrão o bastante para não justificar biblioteca externa.
4. **LDAP como federação `READ_ONLY`** quando um cliente corporativo exigir AD/LDAP — Keycloak nunca duplica a senha. Os três achados de `parentId`/`userObjectClasses`/`bindCredential` (§3.4) ficam documentados aqui para não serem redescobertos.
5. **SaaS = realm compartilhado + Organizations; dedicado = instância Keycloak inteira separada**, nunca um realm extra dentro da instância compartilhada. Reprovisionamento de qualquer uma das duas passa pelos scripts de bootstrap (código), não pelo `partial-export` nativo (que não cobre Organizations).
6. **Logout, expiração e revogação já são suficientes como estão** (`/logout`, `/introspect`, `/revoke` padrão OIDC) — nenhuma extensão customizada necessária.
7. **Acesso de suporte via role `impersonation` do client `realm-management`** atribuída a um usuário dedicado, nunca via conta de admin do realm. Auditoria de impersonation vive em `/events` (tipo `IMPERSONATE`), não em `/admin-events` — os dois precisam ser consultados para uma visão completa de auditoria administrativa no Gate F.

## 5. Consequências

- Nenhuma migração de tecnologia necessária — Keycloak confirmado como IdP único do CMCRM, reduz risco do Gate F.
- Débito técnico documentado, não bloqueante: SAML tem só prova de capacidade de protocolo, sem SP real integrado (fica para quando um cliente concreto exigir); a topologia dedicada foi validada arquiteturalmente e via reprodutibilidade de script, não via uma segunda instância Keycloak física separada rodando lado a lado neste spike (limite de tempo/recursos do host, não um risco técnico não coberto — o mecanismo de reprovisionamento é o mesmo script testado).
- O gap do `partial-export` não cobrir Organizations precisa entrar como item de atenção operacional do Gate F (runbook de disaster recovery do Keycloak precisa combinar export + script de Organizations, não confiar só no export).
- `otpPolicyLookAheadWindow=30` é exclusivo deste realm de teste (conveniência de suíte automatizada) — o realm de produção do Gate F deve manter o padrão do Keycloak (1) ou um valor pequeno equivalente; documentado aqui para não vazar por engano para produção via cópia de configuração.
- O código deste spike (`prototype/packages/spike-03-keycloak`) não é o backend de produção — é a evidência executável desta decisão, incluindo os scripts de bootstrap que o Gate F pode reaproveitar quase diretamente para provisionar o realm real.

## 6. Alternativas descartadas

- **Realm por tenant** — descartado por overhead operacional numa escala de SaaS multi-tenant (provisionamento, upgrade e observabilidade multiplicados por tenant) quando a feature Organizations do próprio Keycloak já resolve o mesmo problema dentro de um realm só, com suporte nativo a IdP/domínio por organização caso um tenant precise disso no futuro.
- **Deixar o id interno da Organization ser a fonte de verdade do tenant** (em vez do `alias`) — exigiria uma tabela de mapeamento Keycloak-id ↔ `organizations.id` só para essa tradução, mais uma peça móvel sem ganho — o alinhamento direto via `alias` remove essa camada inteira.
- **Confiar só no claim padrão `organization`** (sem o mapper dedicado `org_id`) — mantido como redundância documentada, mas `org_id` é o claim canônico que o código do CMCRM deve ler; o nome genérico `organization` fica reservado para o que outras integrações Keycloak-nativas (ex.: Account Console) já esperam por padrão.

## 7. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 04/08/2026 | Primeira versão. Decisão: adotar Keycloak, realm compartilhado + Organizations (alias = UUID de negócio) para SaaS, instância dedicada separada para on-premise. Validação com Keycloak 26.4.7 real, Postgres/OpenLDAP dedicados, 19 testes automatizados passando (login/MFA, JWT, tenant/RLS de ponta a ponta com o Spike 2, ciclo de vida de token, SAML, LDAP, impersonation). 6 achados reais documentados: forma real do claim de organização (array, não objeto); `totpSecret` é bytes brutos, não Base32; `?type=` do `/components` exige `?parent=` junto; `parentId` de componente LDAP precisa ser o UUID do realm, não o nome; `userObjectClasses` múltiplas exigem hierarquia LDAP explícita; auditoria de impersonation fica em `/events`, não em `/admin-events`; `partial-export` não cobre Organizations. |
