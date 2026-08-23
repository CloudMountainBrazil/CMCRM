# CMCRM 15 — Auditoria do Realm do Keycloak (Fase 12, doc 14 §8)

**Status:** concluída · **Data:** 14/08/2026 · **Executor:** Fase 12 do plano de produção
(doc 14 §8.2), decisão do dono D36 · **Fecha:** doc 14 §4.3 item 3

## 1. Objetivo e escopo

O CMCRM delega autenticação ao Keycloak (doc 06 §10.1: "Keycloak autentica. O CMCRM
autoriza."). As 14 fases dos dois programas (engenharia + doc 14) nunca auditaram a
configuração do próprio realm — política de senha, sessão e MFA vivem inteiramente fora
do repositório do CMCRM, dentro do Keycloak. Esta é essa auditoria, deliberadamente
posicionada como última fase da leva de continuação (D36) para avaliar o estado **final**
de identidade/autorização, depois das Fases 8 (alçadas), 9 (e-mail mestre) e 10
(calendário/rate limit) — nenhuma das três alterou configuração do realm em si, então o
que segue reflete o realm desde a Fase 0 do programa original, nunca revisado até agora.

Esta fase é auditoria, não implementação: nenhuma configuração de produção foi alterada.
Todo achado abaixo tem recomendação, mas a correção fica para autorização explícita do
dono (mesmo sendo a última fase da leva — instrução literal do prompt de abertura).

## 2. Ambiente auditado

Existe **uma única instância** do Keycloak em todo o CMCRM — não há separação prod/dev.
Confirmado antes de acessar qualquer configuração:

- Host: `cmcrm-dev-01` (192.168.3.197), o mesmo host de todo o desenvolvimento
- Container: `cmcrm-prod-keycloak` (imagem `quay.io/keycloak/keycloak:26.4`), `docker ps`
  confirma **healthy, up há 2 dias** no momento da auditoria
- `production/infra/keycloak/docker-compose.yml` nomeia o projeto Docker
  `cmcrm-prod-keycloak` deliberadamente desde a Fase 0 do Gate F ("nomeada como produção
  desde já... para nunca reaproveitar o realm efêmero do Spike 3") — mas roda em
  `start-dev` porque não existe hoje uma instalação de produção separada. Portanto: **não
  havia ambiguidade real de qual realm auditar** — só existe um, e é este.
- Realm: `cmcrm` (`production/infra/keycloak/scripts/bootstrap-realm.ts` confirma o nome
  via `KEYCLOAK_REALM`, displayName "CMCRM (produção — cmcrm-dev-01)")
- Portas expostas ao host/LAN: `0.0.0.0:8280→8080` (HTTP, uso interno servidor-a-servidor
  para JWKS) e `0.0.0.0:8443→8443` (HTTPS, usado pelo navegador via `KC_HOSTNAME`)
- Acesso: Admin REST API do próprio Keycloak, autenticado com `KEYCLOAK_ADMIN_USER` /
  `KEYCLOAK_ADMIN_PASSWORD` do `.env` local do `cmcrm-dev-01` (mesmas credenciais que o
  script de bootstrap do repositório já usa) — sem alterar nenhum valor, só `GET`.

## 3. Método

Configuração real exportada via chamadas `GET` autenticadas à Admin REST API do Keycloak
(não inferida do código nem do `docker-compose.yml`), em 14/08/2026, salva em
`cmcrm-dev-01:/home/sakae/audit_keycloak/`:

| Arquivo | Endpoint |
|---|---|
| `realm-config.json` | `GET /admin/realms/cmcrm` |
| `master-realm-config.json` | `GET /admin/realms/master` |
| `browser-flow-executions.json` | `GET /admin/realms/cmcrm/authentication/flows/browser/executions` |
| `required-actions.json` | `GET /admin/realms/cmcrm/authentication/required-actions` |
| `clients.json` | `GET /admin/realms/cmcrm/clients` |
| `cmcrm-users.json` | `GET /admin/realms/cmcrm/users?max=200` (amostra; total real via `/users/count`) |
| `master-admin-user.json` + checagem de `/credentials` | credenciais do superadmin (`master`) |

Essa é a evidência ("config exportada", conforme o critério de aceite do prompt de
abertura) — arquivos JSON reais devolvidos pelo próprio servidor, não uma captura de tela
(mais verificável: contém todos os campos, não só o que aparece na tela do console).

## 4. Achados

### 4.1 — Política de senha ausente em ambos os realms (Alto)

`passwordPolicy` está **vazio** (`None`) tanto no realm `cmcrm` (onde ficam todos os
usuários do produto) quanto no `master` (onde fica o superadmin `admin` que administra o
próprio Keycloak). Sem tamanho mínimo, sem complexidade, sem histórico — qualquer string,
incluindo senhas de um caractere, é aceita como credencial válida.

**Evidência:** `realm-config.json` → `"passwordPolicy": ""` · `master-realm-config.json`
→ mesmo campo vazio.

**Recomendação:** aplicar via Admin API (`PUT /admin/realms/{realm}`, campo
`passwordPolicy`) uma política mínima nos dois realms, por exemplo:
`length(12) and notUsername and notEmail and passwordHistory(5)`. Para o `master`
(superadmin único do servidor), considerar política mais rígida ainda, já que essa conta
tem controle total do Keycloak, não só do CMCRM.

### 4.2 — MFA nunca é exigida, nem para o superadmin (Alto)

O fluxo `browser` do realm `cmcrm` tem o segundo fator (`OTP Form`) dentro do subfluxo
"Browser - Conditional 2FA" com `requirement=CONDITIONAL`, e a condição que o ativa
(`Condition - user configured`) só passa se o usuário **já tiver configurado** um
credential de OTP. `CONFIGURE_TOTP` está `enabled=true` como ação disponível, mas
`defaultAction=false` — ou seja, nenhum usuário novo é obrigado a configurar OTP no
primeiro login. Resultado prático: **ninguém jamais é levado a ativar MFA**, porque a
única porta de entrada (exigir na criação) está desligada.

Confirmado com dado real, não só configuração: o usuário superadmin do `master`
(`KEYCLOAK_ADMIN_USER`) tem **exatamente uma credencial: `password`** — nenhum `otp`.
O usuário `admin@cmcrm-dev.test` (organização principal de desenvolvimento, papel
`org_admin`/e-mail mestre desde a Fase 9) também tem **só `password`**. Amostra de 200
dos 3024 usuários do realm `cmcrm` não mostrou nenhum `requiredActions` pendente de MFA.

**Por que isto importa mais depois das Fases 8-10 (e é por isso que D36 mandou auditar
por último):** a Fase 9 criou o conceito de e-mail mestre — o único `org_admin` de cada
tenant, responsável por toda a organização — e a Fase 8 deu a gestores reais poder de
aprovar desconto financeiro. Ambos os papéis de maior privilégio do produto dependem hoje
de uma única senha, sem política de qualidade (achado 4.1) e sem segundo fator.

**Evidência:** `browser-flow-executions.json` (nível 2, `OTP Form` `requirement=ALTERNATIVE`
dentro de subfluxo `CONDITIONAL`) · `required-actions.json` (`CONFIGURE_TOTP` `defaultAction:
false`) · checagem ao vivo de `/admin/realms/master/users/{id}/credentials` e
`/admin/realms/cmcrm/users/{id}/credentials` para os dois usuários citados.

**Recomendação:** duas mudanças complementares, nenhuma delas exige mudar código do
CMCRM (é configuração pura do Keycloak): (a) marcar `CONFIGURE_TOTP` como
`defaultAction=true` para que todo usuário novo seja obrigado a configurar MFA no
primeiro login; (b) para os usuários já existentes com papel `org_admin` (e-mail mestre)
e para o superadmin do `master`, disparar a required action retroativamente
(`PUT /admin/realms/{realm}/users/{id}` com `requiredActions: ["CONFIGURE_TOTP"]`) — ou,
de forma mais estrutural, adicionar uma execução "Condition - User Role" no subfluxo de
2FA que torne o OTP `REQUIRED` (não `CONDITIONAL`) especificamente para o papel
`org_admin`, independente de já ter sido configurado antes.

### 4.3 — Proteção de força bruta desligada nos dois realms (Alto)

`bruteForceProtected: false` no `cmcrm` e no `master`. Os parâmetros de bloqueio já estão
todos configurados e prontos (`maxFailureWaitSeconds: 900`, `failureFactor: 30`,
`waitIncrementSeconds: 60`, `quickLoginCheckMilliSeconds: 1000`,
`minimumQuickLoginWaitSeconds: 60`, `maxDeltaTimeSeconds: 43200`) — mas como o
interruptor mestre está desligado, nenhum deles tem efeito. Não há limite de tentativas
de login por usuário nem bloqueio temporário de conta.

**Combinado com 4.1 e 4.2:** um agente com acesso à rede local (192.168.3.0/24, onde o
Keycloak escuta em `0.0.0.0:8280`/`8443`) pode tentar senhas ilimitadas contra qualquer
e-mail conhecido, sem política de complexidade a vencer e sem segundo fator a superar.
Isto não é explorável pela internet (o host não está exposto publicamente, é rede
interna), mas é uma cadeia real dentro do perímetro que hoje inclui todo o cluster de
desenvolvimento do usuário.

**Evidência:** `realm-config.json` e `master-realm-config.json`, campo
`bruteForceProtected`.

**Recomendação:** `PUT /admin/realms/{realm}` com `bruteForceProtected: true` nos dois
realms — os demais parâmetros já configurados entram em vigor imediatamente, sem mudança
adicional. Revisar se `permanentLockout: false` (atual) é o desejado ou se o dono prefere
bloqueio permanente até intervenção de admin após N falhas.

### 4.4 — `sslRequired: none` no realm `cmcrm` + refresh token sem rotação (Médio)

O realm `cmcrm` aceita os endpoints de autenticação (`/realms/cmcrm/protocol/...`) sem
exigir HTTPS (`sslRequired: "none"`) — o `master` já está mais restrito
(`sslRequired: "external"`, HTTPS obrigatório fora de `localhost`). Como o container
expõe a porta HTTP (`8280`) para `0.0.0.0`, qualquer host na mesma rede local pode, em
tese, autenticar em texto plano contra essa porta, mesmo que o fluxo real do produto
(`apps/web`) sempre use `8443`/HTTPS. Adicionalmente, `revokeRefreshToken: false` — um
refresh token não é de uso único; se vazar (log, XSS, extensão maliciosa), continua
válido até expirar naturalmente, sem que o uso dele por um segundo agente invalide o
original.

**Evidência:** `realm-config.json`, campos `sslRequired` e `revokeRefreshToken`
(comparado com `master-realm-config.json` para o mesmo campo).

**Recomendação:** alinhar `cmcrm` ao `master` (`sslRequired: "external"`), e considerar
fechar a porta `8280` para fora do host (hoje só é necessária para a própria API buscar
JWKS internamente, que pode continuar via rede Docker interna sem publicar a porta no
host) — isso é mudança de infraestrutura, não do realm, então cabe revisão separada com o
dono antes de aplicar (pode quebrar o fluxo servidor-a-servidor se feito sem cuidado).
Ativar `revokeRefreshToken: true` com `refreshTokenMaxReuse: 0` para rotação real de
refresh token.

### 4.5 — 3024 usuários acumulados no realm, quase todos de teste e2e (Baixo/informativo)

`GET /admin/realms/cmcrm/users/count` retorna **3024**. A amostra inspecionada mostra que
a esmagadora maioria segue o padrão `admin@<slug>-<timestamp>.test` — organizações
efêmeras criadas pelas suítes e2e ao longo de todo o programa (Fases 1 a 14), nunca
limpas. Não é uma vulnerabilidade em si (usuários de teste não têm dado real, e RLS por
`org_id` já isola tudo no Postgres), mas infla a base do Keycloak, torna qualquer futura
auditoria manual pelo console mais lenta, e nenhum dos achados 4.1-4.4 diferencia usuário
real de usuário de teste — corrigir 4.1-4.3 afeta os 3024 igualmente.

**Evidência:** `cmcrm-users.json` (amostra de 200) + contagem real via
`/admin/realms/cmcrm/users/count`.

**Recomendação:** rotina de limpeza (script único, fora do escopo desta fase) que apague
usuários com padrão `*.test` mais antigos que N dias, ou popule/derrube um realm dedicado
a e2e em vez de reaproveitar o `cmcrm` real — decisão de infraestrutura de teste, não
urgente.

## 5. O que NÃO é achado (verificado e correto)

- **Client `cmcrm-web`** (SPA pública): PKCE `S256` obrigatório, `standardFlowEnabled`
  apenas, sem `implicitFlowEnabled` nem `directAccessGrantsEnabled`, `redirectUris`/
  `webOrigins` restritos às origens reais (`https://192.168.3.197:5173/*`,
  `http://localhost:5173/*`) — sem wildcard aberto.
- **Sessão do browser**: `ssoSessionIdleTimeout` 30 min, `ssoSessionMaxLifespan` 10h —
  valores razoáveis para uma sessão de trabalho, sem achado.
- **`offlineSessionMaxLifespanEnabled: false`** existe, mas `offline_access` é escopo
  **opcional** do `cmcrm-web` (não `default`) e nada no código de `apps/web/src/auth/`
  o solicita hoje — risco não é explorável no estado atual do produto, registrado só como
  nota, não como achado numerado.
- **Registro de usuário fechado** (`registrationAllowed: false`) e **e-mails duplicados
  proibidos** (`duplicateEmailsAllowed: false`) — consistente com a regra "1 e-mail = 1
  conta por realm" que a Fase 9 confirmou não ter sido enfraquecida.

## 6. Resumo por severidade

| Severidade | Itens | Corrigido nesta fase |
|---|---|---|
| Crítico | 0 | — |
| Alto | 3 (4.1, 4.2, 4.3) | Não — nenhuma mudança de produção sem autorização do dono |
| Médio | 1 (4.4) | Não |
| Baixo/informativo | 1 (4.5) | Não |

**Nenhum achado Alto ficou sem recomendação clara de correção** — critério de aceite
cumprido. Todos os 5 achados foram registrados no doc 14 §4.3 como itens 53-57.
