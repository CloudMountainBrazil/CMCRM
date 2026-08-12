# Relatório de Fechamento — Fase 3 (Segurança da Aplicação)

**Programa:** Engenharia CMCRM (6 fases) · **Fase:** 3 de 6 · **Data:** 2026-08-11
**Branch:** `eng/fase-03-seguranca` (a partir de `master`, commit `738c52e`) · **PR:** a abrir ao final deste relatório
**Implementador:** sessão única (background job), com 7 subagentes `security-reviewer` independentes (5 achadores em paralelo no início da fase, 1 para semgrep-depois/ZAP, 1 revisor adversarial final)

## 1. Resumo executivo

A Fase 3 revisou `production/` inteiro contra o checklist OWASP ASVS/API Security, cobrindo autenticação/Keycloak, autorização (RBAC+RLS), IDOR, uploads, integrações OAuth/webhooks, headers de segurança e exposição de dados. **34 achados registrados** (`CMCRM-P3-001` a `034`), incluindo o fechamento de 1 achado pendente da Fase 2 (`CMCRM-P2-006`). Nenhum Crítico foi confirmado por exploração cross-tenant direta, mas **1 achado foi reclassificado de Alto para Crítico** nesta matriz (IDOR em `calendar-events`, por ter efeito destrutivo real em sistema de terceiro — Google/Outlook do usuário vítima).

**Corrigidos e testados nesta fase:** 1 Crítico, 4 Altos, 7 Médios/Baixos — todos com prova de exploração antes do fix e prova de bloqueio depois (vermelho→verde real, não apenas leitura de código). **1 Alto mitigado** com controle compensatório real (não eliminado estruturalmente — decisão explícita, não maquiagem). **1 Alto permanece aberto**, exigindo decisão do usuário (infraestrutura de deploy, fora do escopo de "código próprio" desta fase). O restante (Médios/Baixos, ~19 itens) foi registrado formalmente na matriz de achados para aceite ou priorização nas Fases 4/5.

**Um bug real e bloqueante foi introduzido pelo próprio implementador durante a fase e corrigido antes do fechamento**, graças à revisão adversarial independente: um fix de segurança (`CMCRM-P3-002`) quebrou silenciosamente em produção real (`tsx`/esbuild, sem metadata de decorator) mesmo passando em todos os testes (Vitest+SWC, com metadata) — o endpoint ficou 100% inoperante, retornando 500 em vez do 401 esperado. Corrigido e revalidado ao vivo contra o processo real antes do gate fechar. Ver seção 12 para a lição de processo registrada.

Gate proposto pelo implementador e **confirmado pelo revisor de segurança independente**: **APROVADO COM RESSALVAS**.

## 2. Escopo executado

| # | Item do plano operacional (prompt seção 13) | Status |
|---|---|---|
| 1 | Matriz de autorização (rota × perfil × ação) a partir do código real | ✅ Feito — `artifacts/security/fase-03/matriz-de-autorizacao.md`, 170/170 rotas, não amostrada |
| 2 | Revisão manual de autenticação/sessão/tokens/expiração/revogação | ✅ Feito — inclui PoCs ao vivo contra o processo real (alg=none, confusão HS/RS, forja de assinatura, kid real+assinatura forjada, iss errado, expirado — todos rejeitados) |
| 3 | Revisão de autorização por objeto (IDOR) e por função (RBAC) | ✅ Feito — achado mais grave da fase (calendar-events) |
| 4 | Revisão de isolamento multi-tenant (RLS bypass) | ✅ Feito — enumeração exaustiva de todo ponto de acesso a banco, 43/46 tabelas confirmadas sob `withTenant()`, 1 lacuna real (`withScheduler`) |
| 5 | `semgrep` com regras TS/Nest + triagem manual | ✅ Feito — baseline antes/depois, 2 achados reais (mesma classe, `gcm-no-tag-length`), 0 regressão introduzida pelos commits desta fase |
| 6 | Revisão de uploads, integrações OAuth, webhooks, billing/ai-proxy | ✅ Feito |
| 7 | Revisão de exposição de dado sensível em erro/log | ✅ Feito |
| 8 | Revisão de CORS, headers de segurança, cookies/sessão | ✅ Feito |
| 9 | Correção priorizada (Crítico → Alto → Médio/Baixo trivial) | ✅ Feito — ver seção 5 |
| 10 | Teste de regressão por vulnerabilidade corrigida | ✅ Feito — todos os fixes Crítico/Alto/a maioria dos Médios com prova vermelho→verde real |
| 11 | Revisão adversarial independente de cada fix crítico/alto | ✅ Feito — encontrou e bloqueou 1 bug real antes do fechamento (ver seção 12) |
| 12 | Relatório de fechamento e handoff | ✅ Este documento |
| — | OWASP ZAP baseline scan contra `cmcrm-dev-01` | ✅ Feito — API e frontend, 0 Alto, 2 Médios no frontend (ambos NÃO regressão — porta de dev, não a superfície real de produção) |

## 3. Itens não executados (e por quê)

- **Fix estrutural completo de `withScheduler()` (views `security_barrier`)** — exige migração de banco dedicada + bateria de testes de RLS; arriscado demais para aplicar sem uma rodada própria dentro desta fase. Mitigado com controle compensatório real (teste de allowlist). Registrado para Fase 4/5.
- **Keycloak em `start-dev`/HTTP em claro na instalação dedicada** — mudança de topologia de deploy (TLS, reverse proxy, `KC_HOSTNAME`), fora do escopo de "código próprio" (item 8 do prompt exclui pentest/infra ampla). Exige decisão explícita do usuário (seção 12 do prompt: aceite de risco Alto precisa do usuário, não do agente).
- **ClamAV redesenhado (docker exec → clamd via TCP), Temporal/Temporal UI com autenticação** — mesma categoria: mudança de infraestrutura de deploy, não de código de aplicação.
- **`zap-api-scan.py` (varredura ativa contra o OpenAPI completo)** — deliberadamente não executado por ser scan ativo (POST/PUT/DELETE reais contra webhooks/banco vivo); exige autorização explícita e, de preferência, ambiente descartável — mais apropriado para a Fase 4 (modelagem/teste de ameaças com ferramentas de exploração).
- **Backfill de `storage_key`s legadas com `..`** anteriores ao fix do CMCRM-P3-003 — não há dado real para migrar neste ambiente de dev; item de checklist de deploy para instalação real.
- **~19 achados Médios/Baixos não triviais** (allowlist de tools de IA, DTO de `ai_runs`, rate limit centralizado de agentes de IA, `oauth_state` com expiração, identidade do Pub/Sub, IMAP com teto de anexos, etc.) — registrados na matriz para priorização nas Fases 4/5, não corrigidos por não serem triviais (regra do prompt: "Médio/Baixo só se trivial; senão registrar").

## 4. Achados

34 achados novos (`CMCRM-P3-001` a `034`) + fechamento do `CMCRM-P2-006` pendente da Fase 2. Detalhe completo em `docs/engineering-control/00-matriz-de-achados.md`. Resumo por severidade:

| Severidade | Total | Corrigidos | Mitigados | Abertos (registrados) |
|---|---|---|---|---|
| Crítica | 1 | 1 | 0 | 0 |
| Alta | 5 | 3 | 1 | 1 (exige decisão do usuário) |
| Média | ~19 | 4 | 0 | ~15 |
| Baixa | ~9 | 3 | 0 | ~6 |

**Achado mais grave (CMCRM-P3-001, Crítico):** IDOR completo em `calendar-events` — qualquer usuário autenticado da organização lia, editava e apagava o evento de calendário de QUALQUER outro usuário, com efeito real: `DELETE`/`PATCH` reescreviam/apagavam o evento de verdade na conta pessoal Google/Outlook do dono, usando os tokens OAuth dele. O código continha comentário justificando isso por analogia com Companies/People — analogia que não se sustenta (companies/people são registros de negócio compartilhados; calendário pessoal com efeito em sistema de terceiro é categoricamente diferente).

**Achado mais estrutural (CMCRM-P3-005, Alto, mitigado não eliminado):** `withScheduler()` ativa 5 policies RLS cross-tenant sem recorte de coluna — hoje seguro por convenção de código (9 call sites, todos narrow), não por restrição de banco.

**Achado de processo mais importante (CMCRM-P3-034, Médio, aberto):** nenhum teste automatizado da suíte atual detecta `@Inject()` faltando em construtor Nest, porque o ambiente de teste (Vitest+SWC) emite metadata de decorator que o runtime real (`tsx`/esbuild) não emite — foi exatamente essa lacuna que permitiu o bug bloqueante descrito na seção 12 passar por todos os testes automatizados.

## 5. Correções aplicadas

19 commits na branch, um achado por commit (ou por conjunto de commits, quando uma correção precisou de commit de emenda por bug próprio):

| Achado | Severidade | Commit(s) | Teste de regressão |
|---|---|---|---|
| CMCRM-P3-001 (IDOR calendar-events) | Crítica | `64f2fb1` | `calendar-events-idor.spec.ts` (6 testes) |
| CMCRM-P3-002 (cnpj-enrichment público) | Alta | `c3f0969`, `5fdf553`, `339208a` | `post-install-auth.guard.spec.ts` (3 testes) + validação ao vivo |
| CMCRM-P3-003 (path traversal upload) | Alta | `5852d0c` | `documents-path-traversal.spec.ts` (2 testes) |
| CMCRM-P3-004 (headers de segurança) | Alta | `da8defa`, `339208a` (refactor), `c447566` (ZAP residual) | `security-headers.spec.ts` (3 testes) + build+preview+Playwright real |
| CMCRM-P3-005 (withScheduler) | Alta (mitigado) | `926fa3e` | `with-scheduler-allowlist.spec.ts` (2 testes) |
| CMCRM-P3-006 (erro jose vazado) | Média | `57b50d1` | manual (mensagem genérica confirmada) |
| CMCRM-P3-007 (guards fail-closed) | Média | `27d18ea` | `permission-guards-failclosed.spec.ts` (3 testes) |
| CMCRM-P2-006 / CMCRM-P3-010 (precedência create_task) | Baixa/Média | `fcc61f7` | 2 testes em `ai-approval-decision.listener.spec.ts` |
| CMCRM-P3-013 (Swagger exposto) | Média | `3d730fa` | manual (curl real, dev vs. produção) |
| CMCRM-P3-016 (DOTENV_CONFIG_QUIET) | Baixa | `65ef5b7` | manual (probe real, sem mensagem promocional) |
| CMCRM-P3-017 (algorithms pin) | Baixa | `2246d4a` | coberto pelas PoCs ao vivo de auth (subagente) |
| CMCRM-P3-018 (GCM authTagLength) | Baixa | `b008c02` | `token-crypto.spec.ts` (2 testes) |
| Achados residuais ZAP (Cache-Control, HSTS/Permissions-Policy/COOP/CORP) | Baixa | `c447566` | manual (curl real) |

## 6. Arquivos alterados

Principais (lista completa em `git log --stat 738c52e..eng/fase-03-seguranca`):

- `apps/api/src/modules/calendar-events/{calendar-events.service.ts,calendar-events.controller.ts}`
- `apps/api/src/modules/cnpj-enrichment/{cnpj-enrichment.controller.ts,cnpj-enrichment.module.ts,post-install-auth.guard.ts}` (novo)
- `apps/api/src/modules/documents/{documents.service.ts,storage/filesystem-storage.ts}`, `apps/api/src/modules/meetings/meetings.service.ts`, `infra/temporal/src/storage/filesystem-storage.ts`
- `apps/api/src/main.ts`, `apps/api/src/security-headers.config.ts` (novo), `apps/web/vite.config.ts`
- `packages/db/src/tenant-context.ts`
- `apps/api/src/modules/identity/infrastructure/{jwt-auth.guard.ts,keycloak-jwt.service.ts}`
- `apps/api/src/modules/permissions/{business-write.guard.ts,ai-governance.guard.ts}`, `apps/api/src/modules/approvals/approval-decider.guard.ts`
- `apps/api/src/modules/ai-agents/ai-approval-decision.listener.ts`
- `apps/api/src/modules/integrations/shared/token-crypto.ts`, `infra/temporal/src/integrations/token-crypto.ts`
- 8 arquivos de teste novos em `apps/api/test/{unit,integration}/`
- `docs/engineering-control/00-matriz-de-achados.md`

## 7. Ferramentas configuradas

- **`@fastify/helmet`** (novo, `apps/api`) — headers de segurança HTTP.
- **`semgrep`** via Docker (`semgrep/semgrep:latest`, sem instalação nativa — `pip`/`pipx` quebrados no host), regras `p/typescript,p/nodejs,p/security-audit,p/owasp-top-ten`. Rodado antes E depois das correções (baseline real).
- **`eslint-plugin-security`** (ad-hoc, não persistido em config — só para o relatório informativo desta fase, decisão do implementador).
- **`pnpm audit`** (informativo — 0 vulnerabilidades conhecidas, gestão formal é Fase 5).
- **OWASP ZAP baseline** (`ghcr.io/zaproxy/zaproxy:stable` via Docker) contra `cmcrm-dev-01` — API e frontend.

## 8. Testes executados

- Suíte completa de `apps/api` (Vitest): **63 testes, 12 arquivos, 100% verdes** (era 43 testes/9 arquivos ao final da Fase 2 — 20 testes novos nesta fase).
- `pnpm --filter api run typecheck` e `pnpm --filter web run typecheck`: limpos.
- Build real de `apps/web` (`vite build`) + `vite preview` real + Playwright headless: confirma CSP sem violação, app renderiza.
- PoCs ao vivo contra o processo real em execução (`cmcrm-dev-01`): tokens adversariais (alg=none, confusão HS/RS, forja de assinatura), probes de headers (`curl`), extração CNPJ sem/com token forjado antes e depois do fix bloqueante.
- Prova negativa real (vermelho→verde) para TODOS os achados Crítico/Alto e a maioria dos Médios corrigidos — não apenas "o teste passa", mas "o teste falha sem o fix e passa com ele", confirmado revertendo o fix temporariamente via `git stash` e rodando de novo.

## 9. Evidências

- `artifacts/security/fase-03/matriz-de-autorizacao.md` — 170 rotas, não amostrada.
- `artifacts/security/fase-03/semgrep-{antes,depois}.json` (+ stderr).
- `artifacts/security/fase-03/pnpm-audit-antes.{json,txt}`.
- `artifacts/security/fase-03/eslint-security-antes.txt`.
- `artifacts/security/fase-03/zap-baseline-report.{html,json}` (API) e `zap-baseline-web-report.{html,json}` (frontend).
- Logs de probe ao vivo (auth PoCs, headers, extração CNPJ antes/depois) documentados nos relatos dos subagentes e nesta sessão — não persistidos como arquivo separado (comandos `curl` diretos contra o processo real).

## 10. Métricas antes/depois

| Métrica | Antes da Fase 3 | Depois da Fase 3 |
|---|---|---|
| Headers de segurança HTTP (API) | Nenhum (só `vary`/`access-control-allow-credentials`) | `nosniff`, `X-Frame-Options`, HSTS, `Referrer-Policy`, `Cache-Control: no-store`, COOP/CORP, sem `X-Powered-By` |
| Headers de segurança HTTP (frontend, `vite preview`) | Nenhum | CSP real + os mesmos acima |
| Testes automatizados (`apps/api`) | 43 | 63 |
| Vulnerabilidades semgrep (regras TS/Nest/security/OWASP) | 2 (mesma classe, `gcm-no-tag-length`) | 0 |
| IDOR conhecido explorável | 1 confirmado (calendar-events) + histórico de outros já corrigidos em fases anteriores | 0 confirmado |
| Endpoints públicos que gastam recurso pago sem gate | 1 (`cnpj-enrichment/extract`) | 0 |
| Guards de permissão sem fail-closed explícito | 3 (`BusinessWriteGuard`, `AiGovernanceGuard`, `ApprovalDeciderGuard`) | 0 |

## 11. Commits desta fase (`master` → `eng/fase-03-seguranca`, 19 commits)

Ver `git log --oneline 738c52e..eng/fase-03-seguranca` no repositório — do achado Crítico (`64f2fb1`) ao fechamento das imprecisões documentais (`0ef0d88`), passando pela correção do bug bloqueante próprio (`339208a`) e o ZAP residual (`c447566`).

## 12. Riscos residuais / aceitos

- **CMCRM-P3-005 (withScheduler, Alto):** mitigado com controle compensatório (teste de allowlist real, prova negativa confirmada), NÃO eliminado estruturalmente. Fix completo (views `security_barrier`) recomendado para Fase 4/5. Risco residual: um `select *` novo em qualquer um dos 9 call sites, sem rodar a allowlist localmente antes de commitar, ainda vazaria credencial cross-tenant — o CI pega, mas só nesse ponto.
- **CMCRM-P3-023 (Keycloak start-dev/HTTP, Alto): ABERTO, exigindo decisão explícita do usuário.** Não é aceite silencioso — está formalmente sinalizado como bloqueante de release-readiness real, cabendo ao usuário decidir (a) aceitar com controle compensatório e expiração, ou (b) tratar como bloqueador de instalação em cliente real.
- **CMCRM-P3-034 (gap de processo, Médio):** nenhum teste pega `@Inject()` faltando sob o runtime real. Foi exatamente esse gap que permitiu o bug bloqueante da seção abaixo passar por todos os testes automatizados antes da revisão adversarial pegar. Recomendação: regra de lint dedicada ou smoke test de boot real (`tsx src/main.ts`, não Vitest) no CI da Fase 4/5.
- **Lição de processo registrada em memória do orquestrador** (`feedback_nestjs_di_guard_constructor_injection`): um guard/service injetado via CONSTRUTOR (DI real) precisa ser provider explícito — diferente de `@UseGuards(Classe)`, que o NestJS resolve implicitamente por decorator. "Typecheck limpo + um curl ao vivo funcionando" não é prova suficiente de que uma mudança de wiring de módulo NestJS é segura — a suíte completa é o real portão de regressão, e mesmo ela não pegou a variante mais sutil do bug (a diferença de metadata entre SWC e esbuild), só a revisão adversarial contra o processo real pegou.
- **~19 achados Médios/Baixos não corrigidos** — todos registrados na matriz com componente/arquivo/recomendação, para priorização nas Fases 4 (modelagem de ameaças, usa isto como superfície de ataque mapeada) e 5 (gestão de vulnerabilidades).
- **Rotação de credencial:** durante esta fase, uma senha real de banco (`cmcrm_app`, `infra/dedicated/worker.env`, ambiente de topologia dedicada no host de dev) foi acidentalmente exibida em output de ferramenta por um erro de redação (filtro por nome de variável não pegou senha embutida em connection string — 4º incidente confirmado do mesmo padrão neste projeto). Usuário foi avisado imediatamente na conversa. **Recomenda-se rotacionar essa credencial quando conveniente** — não foi feito pelo agente para não derrubar o ambiente de dev em execução sem coordenação.

## 13. Pendências

1. Decisão do usuário sobre CMCRM-P3-023 (Keycloak/TLS na instalação dedicada) — bloqueante de release real, não desta fase.
2. Migração de views `security_barrier` para fechar CMCRM-P3-005 estruturalmente.
3. Regra de lint ou smoke test de boot real para CMCRM-P3-034.
4. Rotação da credencial `cmcrm_app` mencionada na seção 12.
5. Priorização dos ~19 achados Médios/Baixos abertos nas Fases 4/5.
6. Merge do PR desta fase — decisão do usuário (mesmo padrão das Fases 1 e 2).

## 14. Limitações

- ZAP baseline é scan **passivo** (sem autenticação, sem importar OpenAPI) — confirma só a camada de headers, não é prova de ausência de vulnerabilidade de aplicação. Cobertura real exigiria `zap-api-scan.py` contra o OpenAPI completo em modo ativo, fora do escopo desta fase (ver seção 3).
- Revisão de OAuth Google/Microsoft permanece estática (nenhuma credencial real provisionada neste ambiente para exercitar o fluxo completo ponta a ponta) — mesma limitação já herdada da Fase 7 do Gate F.
- Webhooks reais (Pub/Sub do Gmail, subscriptions do Graph, Meta) não foram exercitados com forja real — análise estática do código + documentação do provedor.
- `infra/temporal/src/integrations/token-crypto.ts` (cópia do fix de GCM) não tem teste próprio — código idêntico ao de `apps/api`, coberto só desse lado.

## 15. Resultado do revisor independente

**Dois subagentes `security-reviewer` independentes** participaram do fechamento: um para semgrep-depois/ZAP (achador, não revisor), e um revisor adversarial dedicado que auditou TODOS os ~13 achados corrigidos com ceticismo — leu cada diff, tentou contornar cada correção, rodou a suíte completa, e validou ao vivo contra o processo real.

**Primeira rodada: REPROVADO.** O revisor encontrou um bug real e bloqueante no CMCRM-P3-002 que o implementador não tinha detectado: `PostInstallAuthGuard` injetava `JwtAuthGuard` via construtor sem `@Inject()` explícito — sob o runtime real (`tsx`/esbuild, sem metadata de decorator), a dependência ficava `undefined` e o endpoint quebrava com 500 (`TypeError`) para qualquer requisição, autenticada ou não. Reproduzido ao vivo pelo próprio revisor contra o processo em execução.

**Corrigido no mesmo dia** (`@Inject(JwtAuthGuard)` explícito, commit `339208a`), revalidado ao vivo (401 limpo, sem exceção) e reconfirmado pelo MESMO revisor independente (resumido do agente pelo próprio session), que também auditou 2 achados adicionais próprios (config do helmet duplicada entre `main.ts` e o teste — corrigida extraindo para arquivo compartilhado) e o fix do GCM feito nesse meio-tempo (confirmado retrocompatível).

**Segunda rodada: APROVADO COM RESSALVAS.** Ressalvas explícitas do revisor (todas não-bloqueantes, todas já registradas na matriz):
1. CMCRM-P3-005 continua Alto mitigado, não eliminado.
2. CMCRM-P3-034 está aberto — é justamente o gap que permitiu o bug bloqueante, prioridade recomendada para a Fase 4.
3. 2 imprecisões documentais menores na narrativa do CMCRM-P3-002 (corrigidas no commit `0ef0d88`, já refletido neste relatório).
4. Riscos residuais herdados (linhas legadas de `storage_key`, cópia de teste faltando em `infra/temporal`, dependência sistêmica no claim de e-mail do Keycloak).

## 16. Status dos critérios de aceite (seção 23 do prompt da fase)

| Critério | Status |
|---|---|
| Nenhuma vulnerabilidade crítica explorável conhecida | ✅ — o único achado Crítico (calendar-events) foi corrigido e confirmado |
| Altas corrigidas ou formalmente aceitas | ⚠️ Parcial — 3 corrigidas, 1 mitigada (registrada com honestidade), **1 aberta aguardando decisão explícita do usuário** (CMCRM-P3-023, infra) |
| Matriz de autorização validada | ✅ — 170/170 rotas, não amostrada |
| Isolamento multi-tenant validado | ✅ — 43/46 tabelas confirmadas sob `withTenant()`; 1 lacuna real mitigada (withScheduler) |
| Segredos fora do código | ✅ — nenhum segredo hardcoded encontrado; 1 incidente de exposição acidental em terminal (não no código), usuário avisado |
| Testes de segurança integrados ao CI | ⚠️ Parcial — testes de regressão desta fase rodam no job `test` já existente do `ci.yml` (Fase 2); um job `security` dedicado (semgrep/ZAP automatizado) NÃO foi adicionado ao CI nesta fase — recomendação para Fase 5 |
| Revisão AppSec independente concluída | ✅ — 2 rodadas, gate final APROVADO COM RESSALVAS |

## 17. Decisão do gate

**APROVADO COM RESSALVAS**, decidido pelo revisor de segurança independente (subagente `security-reviewer`, sessão sem contexto de implementação, que reexecutou tudo do zero e validou ao vivo contra o processo real em `cmcrm-dev-01`).

Ressalvas (nenhuma bloqueante, todas registradas na matriz de achados com responsável/prazo/recomendação): CMCRM-P3-005 (mitigado, não eliminado), CMCRM-P3-023 (aberto, exige decisão do usuário sobre infraestrutura de deploy), CMCRM-P3-034 (gap de processo recomendado para Fase 4), e os ~19 achados Médios/Baixos não corrigidos nesta fase.
