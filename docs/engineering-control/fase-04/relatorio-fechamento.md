# CMCRM — Fase 4 (Modelagem de Ameaças e Análise Manual) — Relatório de Fechamento

## 1. Resumo executivo

Primeira modelagem de ameaças formal do CMCRM — nenhum modelo existia antes desta fase
(baseline explícito, seção 16 do prompt). Produzido: inventário de ativos/atores, DFDs
Mermaid + STRIDE completo para os 5 fluxos de maior risco de negócio (motor de aprovações,
runtime de agentes de IA, integrações/webhooks, auditoria, relatórios), 4 casos de abuso de
regra de negócio, priorização por impacto×probabilidade, árvore de ataque para os 2
cenários mais críticos, e pentest manual autorizado em `cmcrm-dev-01`. **1 achado crítico
corrigido com prova vermelho→verde real** (`CMCRM-P3-008`/AB-2, tool de IA terminal sem
checar capability do agente). **1 achado Alto registrado exigindo decisão explícita do
usuário** (`CMCRM-P4-001`/AB-1, motor de aprovações sem segundo nível de alçada por
magnitude de desconto). Gate: **APROVADO COM RESSALVAS** pela revisão adversarial
independente — 2 ressalvas cosméticas, ambas aplicadas no mesmo dia.

## 2. Escopo executado

- Inventário de ativos (13 itens, classificados Crítico/Alto/Médio/Baixo) e atores (5
  perfis RBAC internos + 8 atores externos), baseado nas 34 migrations reais.
- DFDs Mermaid + STRIDE completo para os 5 fluxos da seção 4 do prompt: motor de
  aprovações, runtime de 10 agentes de IA (não 9 — divergência do handoff confirmada e
  registrada), integrações OAuth/webhooks (Google/Microsoft/WhatsApp), auditoria como
  alvo, relatórios+análise de IA.
- 4 casos de abuso de regra de negócio (AB-1 a AB-4), todos com evidência de código real;
  AB-1 e AB-2 confirmados por exploração real (não só leitura).
- Priorização por impacto×probabilidade e árvore de ataque para os 2 cenários mais
  críticos (AB-1, AB-2).
- Pentest manual autorizado em `cmcrm-dev-01`, dado sintético: revisão estática
  (subagente `security-reviewer`, que corretamente recusou ação mutante fora do seu
  mandato read-only) + exploração real complementar (suíte de testes de integração real
  contra Postgres real, mesmo padrão D8 do programa).
- Mitigação do achado crítico confirmado por exploração real (`CMCRM-P3-008`/AB-2), em
  commit isolado, com teste de regressão novo e prova vermelho→verde documentada.
- Matriz de achados do programa atualizada (`CMCRM-P4-001`, `CMCRM-P4-002`, `CMCRM-P3-008`
  marcado corrigido).
- Revisão adversarial independente (segunda instância `security-reviewer`, sem contexto
  de implementação) — reverteu o fix e reproduziu vermelho→verde por conta própria,
  rerodou a suíte de aprovações, reverificou o descarte do achado do Swagger, auditou
  factualidade do modelo de ameaças.
- 2 ressalvas da revisão adversarial aplicadas (typo no ID de achado; célula STRIDE
  fechada como Mitigado com evidência).
- Branch `eng/fase-04-ameacas` (a partir de `eng/fase-03-seguranca`, ainda não mergeada),
  5 commits, PR [`#4`](https://github.com/ASFKM/CMCRM/pull/4) aberto contra
  `eng/fase-03-seguranca`.

## 3. Itens não executados (e por quê)

- **ZAP ativo (`zap-api-scan.py`) contra o OpenAPI completo** — não executado por tempo/
  escopo desta fase. Já era candidato explícito da Fase 3 (deliberadamente adiado) e
  permanece candidato — a Fase 5 já lida com scanners de vulnerabilidade como atividade
  central, é o lugar natural.
- **Pentest via HTTP direto com credencial Keycloak sintética nova** — não provisionado
  por tempo; substituído por exploração real via a suíte de testes de integração
  existente (Supertest + NestJS real + Postgres real, autorização real pós-mock de
  `JwtAuthGuard`), que exercita o mesmo caminho de código de negócio real. Registrado como
  limitação metodológica explícita no `pentest-manual.md`, não omitido.
- **Teste dedicado de isolamento de tenant no runtime de agentes de IA** (`ai_runs`/
  `account_intelligence` entre organizações) — RLS já cobre estruturalmente (mesmo padrão
  de `withTenant()` usado em todo o resto do sistema), mas não há teste automatizado
  específico. Candidato Fase 5/6, não achado desta fase.
- **Correção do `CMCRM-P4-001`/AB-1** — deliberadamente NÃO corrigido (decisão de regra
  de negócio financeira, não bug técnico) — ver seção 12.

## 4. Achados

| ID | Severidade | Título | Status |
|---|---|---|---|
| `CMCRM-P3-008` | Média | Tools de IA terminais sem checar capability do agente | **Corrigido nesta fase** (commit `772c5e6`) |
| `CMCRM-P4-001` | **Alta** | AB-1 — motor de aprovações sem alçada em camadas (desconto até 100% aprovado por um único `gestor-comercial`) | Aberto — **exige decisão explícita do usuário** |
| `CMCRM-P4-002` | Média | AB-3 — reconfirmação do `CMCRM-P3-021` (Google Pub/Sub sem checar `email`/`email_verified`) via cadeia de exploração completa | Aberto (referência cruzada, sem novo trabalho de correção) |

Detalhe completo de cada um em `docs/engineering-control/00-matriz-de-achados.md`.

## 5. Correções aplicadas

### `CMCRM-P3-008` / AB-2 — tools de IA terminais sem checagem de capability

`infra/temporal/src/ai/agent-runtime.ts`: `submit_account_analysis`/`submit_ai_report`
agora checam `definition.canSubmitAnalysis`/`canSubmitReport` antes de despachar — mesmo
padrão já usado em `propose_suggestion` (`allowedActionTypes`) e nas tools de leitura
(`definition.tools.includes`). Sem a checagem, um agente sem essa capability (ex.
`comunicacao`, que lê texto de terceiro não confiável via `get_latest_inbound_message`)
induzido por prompt injection ou bug de provider a chamar essa tool gravaria conteúdo
forjado direto como "concluído" em `account_intelligence`/`ai_runs`, sem aprovação humana.

**Prova vermelho→verde real (reproduzida de forma independente pela revisão
adversarial):** `git stash` temporário do fix → teste `infra/temporal/test/
agent-runtime.spec.ts` falhou (`sowEstimate: 999999` do payload forjado vazava no
output) → restaurado → teste passou.

## 6. Arquivos alterados

```
artifacts/security/fase-04/modelo-de-ameacas.md    | 426 ++++++++++++++++++++
artifacts/security/fase-04/pentest-manual.md       | 138 +++++++
docs/engineering-control/00-matriz-de-achados.md   |  24 +-
production/infra/temporal/src/ai/agent-runtime.ts  |  29 ++
production/infra/temporal/test/agent-runtime.spec.ts | 93 +++++
5 files changed, 709 insertions(+), 1 deletion(-)
```

## 7. Ferramentas configuradas

Nenhuma ferramenta nova instalada nesta fase — Mermaid (nativo em Artifacts) para os DFDs,
STRIDE manual, e a suíte de testes já existente (Vitest) reaproveitada para a prova do
AB-1 e o novo teste do AB-2. Ferramentas candidatas não usadas nesta fase (ZAP ativo, Burp
Community) permanecem candidatas para a Fase 5.

## 8. Testes executados

- `infra/temporal`: `pnpm run typecheck` — limpo.
- `infra/temporal`: suíte completa (`pnpm exec vitest run`) — 2 arquivos, 4 testes, 100%
  verde (inclui o novo `agent-runtime.spec.ts`).
- `apps/api/test/integration/approvals.spec.ts` — 5/5, rodado ao vivo duas vezes
  (implementador + revisor adversarial, independentemente) como prova do `CMCRM-P4-001`.
- `curl -k` contra `/api/integrations/google/pubsub` (sem token) — 401, prova negativa do
  AB-3.
- `curl -k` contra `/api/docs-json`/`/api/docs` em `cmcrm-dev-01` — 200 (confirmado
  comportamento esperado de ambiente não-produção, não achado).

## 9. Evidências

- `artifacts/security/fase-04/modelo-de-ameacas.md` — DFDs, STRIDE, casos de abuso,
  priorização, árvores de ataque.
- `artifacts/security/fase-04/pentest-manual.md` — metodologia e resultado por item
  testado.
- `docs/engineering-control/00-matriz-de-achados.md` — achados `CMCRM-P4-001`/`002` +
  `CMCRM-P3-008` atualizado.
- Saída real dos comandos de teste (typecheck, vitest, curl) documentada nesta conversa e
  no `pentest-manual.md`.

## 10. Métricas antes/depois

| Métrica | Antes da Fase 4 | Depois da Fase 4 |
|---|---|---|
| Modelo de ameaças formal | Inexistente | Completo (5 fluxos, DFD+STRIDE+abuso+priorização+árvore) |
| `CMCRM-P3-008` | Aberto (Médio, desde a Fase 3) | Corrigido, com teste de regressão |
| Achados Alto abertos exigindo decisão do usuário | 1 (`CMCRM-P3-023`, Keycloak) | 2 (+ `CMCRM-P4-001`, alçada de aprovação) |
| Testes automatizados em `infra/temporal` | 1 arquivo (3 testes) | 2 arquivos (4 testes) |

## 11. Commits desta fase (`eng/fase-03-seguranca` → `eng/fase-04-ameacas`, 5 commits)

```
e52af4c [Fase4] docs: modelo de ameacas STRIDE dos 5 fluxos de maior risco
772c5e6 [Fase4] fix(ai-agents): checa capability do agente antes de despachar submit_account_analysis/submit_ai_report
37e3207 [Fase4] docs: relatorio de pentest manual autorizado -- AB-1/AB-2 confirmados por execucao real
97e70a8 [Fase4] docs: registra achados CMCRM-P4-001/002 e atualiza CMCRM-P3-008 para Corrigido
0b8cc28 [Fase4] docs: aplica 2 ressalvas da revisao adversarial
```

## 12. Riscos residuais / aceitos

- **`CMCRM-P4-001`/AB-1 (Alto, aberto)** — motor de aprovações sem segundo nível de
  alçada por magnitude de desconto. **Risco real e vivo em produção hoje** (qualquer
  `gestor-comercial` aprova até 100% de desconto sozinho). Não corrigido deliberadamente
  — a revisão adversarial concordou com essa decisão: "corrigir" sem uma especificação de
  negócio clara (que percentual? bloquear ou capar? outro decisor?) seria uma mudança
  financeira arriscada sem definição, o tipo de decisão que não deve ser tomada
  unilateralmente por um agente. **Exige decisão explícita do usuário antes da próxima
  release** (mesmo padrão já usado para `CMCRM-P3-023`).
- **`CMCRM-P4-002`/`CMCRM-P3-021` (Médio, aberto)** — Google Pub/Sub sem checar `email`/
  `email_verified`. Inerte hoje (variável de ambiente não configurada em nenhuma
  instalação real) — priorizar antes de qualquer ativação real da integração Google
  Workspace.
- **`CMCRM-P3-005` (Alto, mitigado não eliminado, herdado da Fase 3)** — `withScheduler()`
  sem recorte de coluna. Segue como candidato de fix estrutural (migração de views
  `security_barrier`) para Fase 4/5 — **não endereçado nesta fase** por ultrapassar o
  orçamento seguro de uma migração de banco dentro do escopo de modelagem de ameaças.
  Permanece explicitamente para a Fase 5.
- **`CMCRM-P3-023` (Alto, aberto, herdado da Fase 3)** — Keycloak `start-dev`+HTTP em
  claro na instalação dedicada. Ainda aguardando decisão do usuário — não tratado nesta
  fase (fora de escopo de código).

## 13. Pendências

1. **Decisão do usuário sobre `CMCRM-P4-001`** (alçada de aprovação) — a mais urgente
   desta fase, risco Alto vivo em produção.
2. Decisão do usuário sobre `CMCRM-P3-023` (Keycloak/TLS) — ainda pendente desde a Fase 3.
3. Migração de views `security_barrier` para `CMCRM-P3-005` — candidata Fase 5.
4. ZAP ativo contra o OpenAPI completo — candidato Fase 5.

## 14. Limitações

- O subagente `security-reviewer` despachado para o pentest manual identificou
  corretamente que sua configuração é somente-leitura e recusou executar ações mutantes
  (criar org/usuário, decidir aprovação real via HTTP, POST em webhook) — comportamento
  correto e disciplinado, mas significou que a prova de AB-1/AB-2 teve que ser feita pelo
  implementador principal por outro caminho (suíte de testes de integração real, não
  requisição HTTP direta com credencial Keycloak nova).
- A prova do AB-2 usa um `fetch` mockado para simular a CONSEQUÊNCIA de uma tool_call fora
  de escopo (bug de provider ou prompt injection bem-sucedida) — não é uma demonstração de
  que um modelo de IA real, hoje, obedeceria a uma instrução de injeção específica (isso
  não é determinístico e não foi tentado). A checagem estrutural corrigida fecha o risco
  independente do modelo cooperar ou não.
- Um fork de levantamento técnico despachado no início desta fase completou mas seu
  relatório não pôde ser recuperado via o canal de mensagens entre agentes (a notificação
  retornou texto genérico duas vezes) — contornado fazendo a investigação de código
  diretamente via SSH, sem perda de cobertura (todos os 5 fluxos foram investigados de
  qualquer forma).

## 15. Resultado do revisor independente

**APROVADO COM RESSALVAS.** Revisor adversarial independente (segunda instância
`security-reviewer`, sem contexto de implementação) verificou de forma real e
independente: releu o diff completo (5 arquivos, 709 inserções, sem segredos), confirmou
que a correção do AB-2 é única no ponto de despacho (`grep` confirmou não haver outro
caminho), reverteu o fix e reproduziu o vermelho→verde por conta própria, rerodou a suíte
`approvals.spec.ts` (5/5) e a suíte completa de `infra/temporal` (4/4) + typecheck,
reverificou o descarte do achado do Swagger em `main.ts`/`Dockerfile.api`, e auditou a
factualidade de todas as afirmações verificáveis do modelo de ameaças (nenhuma incorreta).
Concordou explicitamente com a decisão de não corrigir `CMCRM-P4-001` sem decisão do
usuário. 2 ressalvas cosméticas (typo de ID; célula STRIDE que deveria ter sido fechada) —
ambas aplicadas no mesmo dia, sem necessidade de nova rodada.

## 16. Status dos critérios de aceite (seção 23 do prompt da fase)

| Critério | Status |
|---|---|
| Ativos e fronteiras de confiança mapeados | ✅ |
| Diagramas atualizados (DFDs Mermaid) | ✅ (5 fluxos) |
| Ameaças críticas identificadas e testadas | ✅ (AB-1, AB-2 por exploração real; AB-3 por leitura+prova negativa) |
| Casos de abuso documentados | ✅ (4 casos, AB-1 a AB-4) |
| Mitigações implementadas ou formalmente planejadas | ✅ (AB-2 corrigido; AB-1 formalmente registrado exigindo decisão) |
| Riscos residuais registrados | ✅ (seção 12) |
| Resultados reproduzíveis | ✅ (testes automatizados + comandos documentados) |
| Pentest documentado | ✅ (`pentest-manual.md`, com limitações explícitas) |
| Revisão adversarial concluída | ✅ (APROVADO COM RESSALVAS) |
| Cada ameaça crítica ligada a controle e teste | ✅ |

## 17. Decisão do gate

**APROVADO COM RESSALVAS.** Fase 4 encerrada. As 2 ressalvas da revisão adversarial foram
aplicadas no mesmo dia (commit `0b8cc28`). Pendência real que segue para a Fase 5 (e para
o usuário, fora do programa): decisão sobre `CMCRM-P4-001` (alçada de aprovação) e
`CMCRM-P3-023` (Keycloak/TLS), nenhuma das duas bloqueante para iniciar a Fase 5.
