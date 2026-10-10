# CMCRM — Registro de Decisões do Programa de Engenharia

Formato: ID, data, decisão, motivo, responsável, alternativas avaliadas.

---

### D1 — Escopo real é `production/`, não a árvore de validação do Gate E
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

O alvo de todas as 6 fases é `production/` (código Gate F, real). A árvore de validação do Gate E (Gate D) é
código descartável e fica **fora de escopo** de lint, testes, SAST/SCA, threat modeling e
observabilidade — exceto onde `production/` tiver dependência real confirmada nele (hoje:
`design-system` ainda morava na árvore de validação do Gate E). Cada fase deve confirmar essa
dependência no início da execução e tratá-la como achado de arquitetura (candidato a mover
para `production/packages`), não silenciar.

**Alternativa avaliada e descartada:** tratar o repo inteiro como escopo único — rejeitada
porque geraria ruído massivo de achados em código que nunca vai a produção, distorcendo
severidade e SLA.

---

### D2 — Uma fase por conversa, branch própria, nunca commit direto em `master`
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

Cada uma das 6 fases roda em conversa nova (sem depender de memória da conversa anterior),
com sua própria branch `eng/fase-0X-<slug>`, PR ou revisão equivalente, e revisor
independente do implementador antes de qualquer merge em `master`. Ver
`00-estrategia-de-branches.md`.

---

### D3 — Modelo SaaS multi-tenant não é uma premissa válida ainda
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

`docs/CMCRM_11_RELEASE_READINESS_E_RUNBOOK_v1.0.md` §2.2 registra que a decisão de produto
sobre o modelo SaaS multi-tenant compartilhado (dedicado-por-tenant vs. rota de
provisionamento com auth de operador) **ainda não foi tomada**. As Fases 3 (segurança) e 4
(ameaças) devem avaliar isolamento de tenant com base no modelo **atual e validado**
(instalação dedicada, RLS por `organization_id`). Qualquer afirmação sobre o modelo SaaS
futuro deve ser marcada explicitamente como hipótese não confirmada, nunca como achado
fechado.

---

### D4 — Working tree sujo é pré-requisito bloqueante da Fase 1
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

No momento da Conversa 0, `master` tem 11 arquivos modificados + 8 novos não commitados
(módulo Copiloto, Fase 20 do doc12, fora do escopo deste programa). Antes de estabelecer
qualquer baseline de qualidade (Fase 1), a sessão que abrir a Fase 1 deve, nesta ordem:

1. Rodar `git status` e confirmar o que ainda está sujo (pode já ter mudado desde 10/08).
2. Se ainda sujo: perguntar ao usuário se deve (a) commitar o WIP do Copiloto numa branch
   própria dele antes de seguir, (b) aguardar o usuário finalizar/commitar por conta
   própria, ou (c) prosseguir mesmo assim excluindo esses arquivos específicos do baseline
   (documentando quais).
3. Só depois disso, criar a branch `eng/fase-01-qualidade` a partir de uma `master` limpa.

Isso é uma pergunta genuinamente bloqueante (estado de outro trabalho em progresso do
usuário) — não uma hipótese a assumir sozinho, por conflitar com "preserve alterações
existentes do usuário" e "nunca descarte trabalho sem autorização explícita".

---

### D5 — Ferramentas: preferência por OSS self-hosted / sem lock-in, alinhado ao padrão já usado no AEGIS
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

Onde havia empate técnico entre uma ferramenta SaaS paga e uma OSS self-hostável
(observabilidade, gestão de vulnerabilidades), o Plano Mestre recomenda a opção OSS
self-hostável, pelo mesmo padrão já validado em produção real no AEGIS v3 (OpenTelemetry
real de ponta a ponta, Trivy+KEV/EPSS/OSV para vulnerabilidades — ver memórias
`project_aegis_v3_fase6_observabilidade_incident_engine` e
`project_aegis_v3_fase7_vulnerability_pack`). Isso evita custo recorrente e lock-in, e
reaproveita conhecimento operacional já existente. Cada fase deve reconfirmar a escolha
final considerando o estado real do ambiente no momento da execução — este é um ponto de
partida, não uma obrigação irrevogável.

---

### D6 — Vitest+unplugin-swc (não Jest) para testes de `apps/api`, decidido na Fase 2
**Data:** 2026-08-11 · **Responsável:** Implementador da Fase 2

O prompt da Fase 2 (seção 14) deixava a escolha condicionada: Vitest por padrão, Jest como
fallback "se ao inspecionar os decorators do Nest você concluir que Vitest tem atrito real
de compatibilidade". Verificado na prática: o transform padrão do Vitest (esbuild) NÃO emite
`decoratorMetadata` (exigido por `reflect-metadata`/injeção de dependência do NestJS) — mas
`unplugin-swc` + `.swcrc` (`decorators: true`, `decoratorMetadata: true`) resolve isso sem
trocar de runner. Confirmado funcionando com `@nestjs/testing` real (`Test.createTestingModule`),
guards reais, e bootstrap completo de módulos via Fastify. **Decisão: Vitest, sem atrito real
que justificasse Jest.**

**Alternativa avaliada e descartada:** Jest — descartado porque Vitest já é natural em
`apps/web` (Vite) e a única barreira real (decorators) tinha solução direta e já provada em
produção (SWC é o transform recomendado pela própria documentação do NestJS para builds
rápidos).

---

### D7 — Banco de teste efêmero isolado (nunca o banco de dev), mesmo padrão de roles em produção
**Data:** 2026-08-11 · **Responsável:** Implementador da Fase 2

Testes de integração/isolamento cross-tenant/migration precisam de um Postgres real (RLS não
é testável com mock). Decisão: `docker-compose.test.yml` dedicado (porta 5546, tmpfs,
container/volume/nome distintos de `cmcrm-prod-postgres`/5545) — nunca o banco de
desenvolvimento. Usa os MESMOS 3 papéis de produção (`cmcrm_migrator` dono/bypassa RLS,
`cmcrm_app` RLS-forçado via `withTenant()`, `cmcrm_bootstrap` insert-only) para que o teste
de isolamento exercite o caminho REAL da aplicação, não uma simulação. Credenciais de teste
(`packages/db/.env.test`) são fixas, não-secretas (banco tmpfs descartável, só
`127.0.0.1:5546`) e commitadas de propósito (mesmo espírito de `.env.example`) para
reprodutibilidade em CI sem setup manual — `!.env.test` adicionado ao `.gitignore` raiz.

**Alternativa avaliada e descartada:** mock de Kysely/RLS — descartada porque o objetivo
central da fase (provar isolamento multi-tenant) exige o motor de RLS real do Postgres, que
nenhum mock reproduz fielmente.

---

### D8 — Testes bootstrapam módulos NestJS reais (não toda a `AppModule`), `JwtAuthGuard` é o único mock
**Data:** 2026-08-11 · **Responsável:** Implementador da Fase 2

Testes de integração HTTP (Supertest) sobem `Test.createTestingModule` só com os módulos
necessários ao fluxo testado (ex. `ApprovalsModule`+`DbModule`) em vez da `AppModule`
inteira — a `AppModule` completa puxaria ~35 módulos, muitos com dependência externa real
(Google/Microsoft OAuth, Anthropic, IMAP) que exigiriam credencial real só para o processo
subir. Único mock em toda a suíte: `JwtAuthGuard` (a fronteira de AUTENTICAÇÃO — verificar
JWT contra Keycloak real está fora do escopo de teste automatizado desta fase). Toda
AUTORIZAÇÃO depois dele (`BusinessWriteGuard`, `ApprovalDeciderGuard`, `OrgAdminGuard`) roda
de verdade, contra o banco de teste real.

**Alternativa avaliada e descartada:** subir Keycloak real (via docker) para obter tokens
JWT reais — descartada por custo/tempo de infraestrutura desproporcional ao ganho (a
fronteira de autenticação em si, `KeycloakJwtService.verify()`, já foi provada
manualmente/e2e em fases anteriores; o risco real desta fase é autorização/isolamento pós-
autenticação, não a verificação de assinatura JWT em si).


---

### D9 — Dashboard de vulnerabilidades: Matriz de Achados + artifacts de CI, não DefectDojo
**Data:** 2026-08-11 · **Responsável:** Implementador da Fase 5
**Correção 2026-08-11 (mesmo dia, achado real do teste ponta a ponta, PR #5):** a versão
original desta decisão assumia que o GitHub Security tab nativo receberia os uploads SARIF
automaticamente — **falso**. Confirmado via execução real do CI (não simulação): `github/
codeql-action/upload-sarif` falha com "Advanced Security must be enabled for this
repository to use code scanning" — `gh api repos/ASFKM/CMCRM` confirma
`security_and_analysis: null`. GitHub Advanced Security é recurso pago por committer ativo
em repositório privado, não habilitado nesta organização, e habilitá-lo é decisão de custo
do usuário (seção 12 do prompt), não deste programa. Os 3 motivos abaixo continuam válidos
para "não DefectDojo", mas o motivo 3 (Security tab) foi substituído por artifacts de CI —
ver texto atualizado.

A seção 14 do prompt da Fase 5 apresentava duas opções: **DefectDojo** (self-hostável,
completo, tracking de ciclo de vida de achados, mas é mais um serviço de longa duração para
operar — banco próprio, upgrades, backup) vs. **a própria Matriz de Achados como dashboard
mínimo** (Markdown já existente, `00-matriz-de-achados.md`, menor custo operacional).
Decisão: **Matriz de Achados + relatórios SARIF/JSON publicados como artifact de cada run de
CI** (`actions/upload-artifact`, retention 90-365 dias conforme o job), sem provisionar
DefectDojo e sem depender de GitHub Advanced Security (indisponível hoje neste repositório).

**Motivos:**
1. **D5 já registrava a preferência por OSS self-hostável, mas condicionada a reconfirmação
   por fase** — "cada fase deve reconfirmar a escolha final considerando o estado real do
   ambiente no momento da execução". O estado real hoje: uma única instalação dedicada, um
   programa de 6 fases ainda em andamento, volume de achados abertos simultaneamente baixo
   (~5-10 por fase, ver Matriz) — abaixo do ponto em que uma ferramenta de tracking dedicada
   paga o custo de operar (autenticação própria, backup, patch de segurança do PRÓPRIO
   DefectDojo — ironia de adicionar superfície nova a um programa que existe para REDUZIR
   superfície).
2. **Seção 12 do prompt** já classifica "instalar e operar um serviço adicional de longa
   duração" como Ação que Exige Aprovação explícita do usuário — não uma decisão que um
   agente possa tomar sozinho sem essa aprovação, e o prompt define a Matriz como decisão
   *default* na ausência de justificativa forte para o contrário (seção 14: "menor custo,
   decisão default se não houver justificativa forte para mais um serviço"). Não há
   justificativa forte hoje.
3. **(Corrigido) Security tab nativo não está disponível — artifact de CI cobre o mesmo
   papel operacional, com uma etapa manual a mais.** Achados SARIF/JSON de `sast`
   (semgrep), `sca` (pnpm audit), `secrets` (gitleaks), `iac-scan`/`container-scan` (Trivy)
   e `release` (Grype) são publicados como artifact de cada run (`actions/upload-artifact`)
   — download manual em vez de visualização automática consolidada, mas sem custo
   recorrente e sem depender de um recurso pago não habilitado. O que falta (SLA por
   achado, aceite de risco com data de expiração, triagem humana registrada) continua sendo
   o que a Matriz de Achados em Markdown já faz, agora com as colunas formalizadas
   (`00-matriz-de-achados.md`).

**Gatilho de revisão futura:** se o volume de achados abertos simultaneamente ultrapassar
~30 (sinal de que a Matriz em Markdown vira difícil de navegar/priorizar manualmente), se o
produto avançar para o modelo SaaS multi-tenant (R6/D3) com múltiplas instalações reais
simultâneas (hoje é 1 instalação dedicada), OU se o usuário decidir habilitar GitHub
Advanced Security (custo aceito), revisitar esta decisão — DefectDojo (ou o Security tab
nativo, se GHAS for habilitado) voltam a ser candidatos justificados nesse cenário, não
hoje.

**Alternativa avaliada e descartada:** DefectDojo — descartado por custo operacional
recorrente desproporcional ao volume real de achados do programa hoje, e por exigir
aprovação explícita do usuário (seção 12 do prompt) que não foi solicitada nem necessária
dado o critério de decisão default já presente no próprio prompt da fase.

### D10 — CMCRM-P3-023: Keycloak em modo produção, TLS terminado externamente
**Data:** 2026-08-12 · **Responsável:** dono do produto

`start-dev` do Keycloak na instalação dedicada (achado da Fase 3, Alto) corrigido para
`start` (modo produção) + `--proxy-headers=xforwarded`, confiando em terminação TLS externa
já existente na instalação real do cliente (fora deste repositório) -- não foi adicionado um
proxy reverso novo ao `docker-compose.yml`, apenas corrigida a configuração do próprio
Keycloak para operar corretamente atrás de um proxy que já existe. `KC_HOSTNAME` deixou de
ser hardcoded para `localhost`, tornando-se configurável via `KEYCLOAK_HOSTNAME`/
`KEYCLOAK_HOSTNAME_PORT` (default preservado só para a simulação de fidelidade local em
`cmcrm-dev-01`). Provado ao vivo: `docker compose up` real de `postgres`+`keycloak` isolados,
healthcheck `healthy`, log confirmando `Profile prod activated`.

**Alternativa avaliada e descartada:** adicionar um proxy reverso (Caddy/Nginx) diretamente
ao `docker-compose.yml` da instalação dedicada -- descartada porque o usuário confirmou que
a instalação real já tem essa camada externamente; adicionar um segundo proxy duplicaria
responsabilidade sem necessidade.

### D11 — CMCRM-P4-001: alçada de aprovação bloqueia acima do teto da organização, sem criar segunda alçada nova
**Data:** 2026-08-12 · **Responsável:** dono do produto

Motor de aprovações (achado da Fase 4, Alto) sem teto de magnitude na aprovação -- um único
`gestor-comercial` aprovava qualquer desconto, até 100%. Decisão do usuário: em vez de
construir uma segunda alçada real (papel de diretor/VP, fila de segundo nível -- escopo
maior, não construído), reaproveitar o campo já existente `discount_approval_threshold_percent`
como teto também no caminho de APROVAÇÃO (antes só era aplicado na rejeição). Efeito
colateral aceito conscientemente: como a fila de aprovação só existe para itens que já
excedem esse teto, a aprovação de 1 nível fica bloqueada por design para todo item que chega
a esse fluxo -- não há mais como um único `gestor-comercial` aprovar nada acima do teto até
uma segunda alçada real ser construída (item de backlog novo, fora do escopo desta
correção). Corrigido em `markItemDiscountApproved()`, prova real: 403 quando acima do teto,
200 quando o teto é elevado depois pelo dono da organização (reavaliação em tempo real, não
congelada no momento do submit) -- `apps/api/test/integration/approvals.spec.ts`, 6/6 verde.

**Alternativa avaliada e descartada:** reutilizar o mesmo `discount_approval_threshold_percent`
como teto de disparo E de aprovação simultaneamente sem bloquear nada -- descartada na
primeira tentativa de implementação por ser logicamente inconsistente (todo item que chega à
fila já excede esse valor por definição; aplicar o mesmo número como teto de aprovação
tornaria a aprovação sempre bloqueada de qualquer forma, mas sem a clareza de ser uma decisão
deliberada -- corrigido antes de implementar, não depois).

