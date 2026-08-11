# CMCRM — Registro de Decisões do Programa de Engenharia

Formato: ID, data, decisão, motivo, responsável, alternativas avaliadas.

---

### D1 — Escopo real é `production/`, não `prototype/`
**Data:** 2026-08-10 · **Responsável:** Orquestrador Principal (Conversa 0)

O alvo de todas as 6 fases é `production/` (código Gate F, real). `prototype/` (Gate D) é
código descartável e fica **fora de escopo** de lint, testes, SAST/SCA, threat modeling e
observabilidade — exceto onde `production/` tiver dependência real confirmada nele (hoje:
`design-system` ainda mora em `prototype/packages/`). Cada fase deve confirmar essa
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
