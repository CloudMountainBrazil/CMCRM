# 08 — Pendências

## Squawk na 0176: exceção aceita (decisão do dono de 24/12/2026)

- A 0176 troca o CHECK de `trigger_type` por um mais amplo (entra `chegar_data`), e o squawk acusa `ban-drop-constraint`. Resposta do dono no formulário: "Autorizar só esta (Recomendado)".
- A exceção é um `squawk-ignore ban-drop-constraint` só nessa instrução; a regra continua ligada para as demais.

## CMIaM em toda instalação (22/12/2026)

- **Conta mestre:** recusar `POST /users/:id/master` em modo integrado travaria o desligamento do mestre pelo CMIaM. Aguarda decisão.
- **es-toolkit 1.50.0** (GHSA-mc5p-3gj7-h877, corrigido na 1.53.1): vem de `recharts` 3.10.1, sem import direto. A troca pede install e fica para depois do SSD.


## TAREFA X1 (obra do roadmap, Fase 1, 28/10/2026) — limite do proxy de enriquecimento dimensionado sem tráfego real para medir

Medido para dimensionar o limite de vazão do proxy de enriquecimento de EMPRESA que o CMSaaS
está construindo (decisão do dono 28/10, Q1: "Proxy completo no ciclo"): `enrichment_runs` (o
histórico do botão "Enriquecer agora") tinha **0 linhas** em `cmcrm-dev-01` e **2 linhas** em
`cmcrm-demo-01` (23–24/09/2026); `companies.enriched_at` populado em 1 empresa no dev e 6 na
demo. Nenhum dos dois ambientes tem volume real de uso — são dev e demo, não produção (não
existe servidor de produção nesta casa). A recomendação de limite em
`docs/04-INTEGRACOES.md` § BrasilAPI foi construída pelo teto arquitetural do que o código
permite hoje (nenhum caminho automático/em lote; todas as chamadas são 1:1 com uma ação humana
— clique, blur, submit), não por média observada.

**Pendência real**: quando a instalação dev ou algum ambiente do CMCRM passar a ter uso real
recorrente (ou quando o proxy do CMSaaS entrar em produção e puder medir pelo próprio lado),
re-medir `enrichment_runs`/instrumentação por chamada (hoje em
`data-proxy.client.ts` — o arquivo era `brasilapi.client.ts` até a TAREFA X2, Fase 2,
29/10/2026, quando a chamada deixou de ir direto à BrasilAPI e passou a ir pelo data-proxy do
CMSaaS) e comparar com o limite fixado — o número desta tarefa é um ponto de partida seguro,
não uma medição definitiva. Ver `/tmp/obra-f1/X1-volume.md` (produzido pelo agente que mediu)
para o mapa completo de chamadas e a conta do limite.

## TAREFA X2 (Fase 2, 29/10/2026) — campos que o data-proxy do CMSaaS ainda não devolvia — RESOLVIDA pela TAREFA X2B (29/10/2026)

Medido ao vivo contra o proxy do dev (`/tmp/obra-f2/X2-campos.md`): o provider que respondia
(`opencnpj`) não devolvia descrição do CNAE, CNAEs secundários, motivo da situação cadastral,
códigos de natureza jurídica/porte, complemento de endereço, código IBGE do município, Simples
Nacional, MEI, nem histórico de regime tributário.

**Resolvida**: o CMSaaS (`obra-f2/x2s`, `3be2f9a`) passou a emitir as 10 chaves e
`data-proxy.client.ts::buildResult` (TAREFA X2B) passou a mapeá-las — confirmado por chamada
real ao proxy do dev (`33000167000101`, ver `/tmp/obra-f2/X2B-retorno.md`). **Gap real que
sobra, não é bug**: `companySizeCode`, `municipalityIbgeCode` e `taxRegimeHistory` continuam
`null`/`[]` quando o fornecedor que respondeu a ESTA chamada é o OpenCNPJ (hoje o de maior
prioridade na cadeia do data-proxy) — ele não tem equivalente para os três; voltam quando o
cache cair para `minhareceita`/`brasilapi` (ver `X2S-campos.md`, bloco Gaps que ficam).

## TAREFA X2 (obra do roadmap, Fase 2, 29/10/2026) — host bare (fora de container) não resolve MagicDNS do CMSaaS

`cmcrm-dev-01` fora dos containers Docker (`nohup` direto no host, como worktree de
desenvolvimento) não resolve o FQDN MagicDNS de `CMSAAS_BASE_URL`
(`saasmanager-01.tail7af88b.ts.net`) — `/etc/resolv.conf` do host usa só o AdGuard da casa
(192.168.3.210/.220), sem o resolvedor Tailscale (100.100.100.100). O conserto do
`agent-admrede` (ADM4, 28/10/2026, `dns:` no `docker-compose.yml` de `production/infra/
dedicated/`) cobre só os containers `cmcrm-dedicated-*`, não um processo solto no host.
**Pendência real**: qualquer frente desta Fase 2 que teste via `nohup` no host uma
funcionalidade que fala com o CMSaaS (data-proxy desta tarefa, mas também ai-proxy/heartbeat)
vai cair no mesmo buraco. Não corrigido aqui (DNS/infra não é mandato deste executor) — só
contornado para a prova desta tarefa, localmente e sem tocar o host (Node `--import`
preferindo o resolvedor Tailscale antes do padrão do SO, fora do repositório). Registrado para
o dono avaliar um conserto permanente (`agent-admrede`) equivalente ao `dns:` do
`docker-compose.yml`, mas para o host em si — ou para os scripts `dev:api`/`dev:web` do
`package.json` raiz.

## ETAPA 3D (doc 20) — laço `AI_PROVIDERS` removido; `ai_runs.provider`/`model` passam a ser `null` nesta via

Convertidos (20/10/2026, `infra/temporal/src/ai/agent-runtime.ts` e `packages/ai-gateway/src/
gateway.ts`): o loop de tool-calling dos 10 agentes saiu de `POST /api/ai-proxy/chat`
(passthrough do dialeto nativo do provedor, `callOpenAi`/`callAnthropic`, removidos) para `POST
/api/ai-proxy/generate-text` em modo ferramentas (`chatComFerramentasViaGateway`, contrato
agnóstico `messages[]`/`tools`, sem `provider`/`model`) — medido real contra o CMSaaS, ver
`07-PROVA.md`.

**O bloqueio da ETAPA 3C caiu nesta fase.** A regra que mantinha o laço `AI_PROVIDERS`
(`activities.ts:2036-2095`) exigia prova de resiliência em estado PROVOCADO antes de remover —
prova estruturalmente impossível para este agente (exigiria invalidar credencial de produto já
existente no CMSaaS, outro produto, fora de mandato). A ETAPA 3D mudou a pergunta: medição no
código, não provocação, mostrou que **não havia resiliência para provar**. Desde a ETAPA 3C,
`callModel` manda só `{taskType, messages, tools}` ao ai-proxy — o `provider` que
`runAgentToolLoop` recebia nunca chegava à chamada real, só rotulava `ai_runs.provider`/`model`
via `resolveModelSpec`. As duas "tentativas" do laço (`openai`, depois `anthropic`) faziam a
MESMA chamada ao CMSaaS: vivo em execução, morto em efeito. A prova que faltava deixou de ser
necessária porque o que ela provaria já não existia.

**Achado ativo, não só teórico, medido antes da remoção**: um erro DEFINITIVO (400/401/403/404)
a meio do loop de passos de `runAgentToolLoop` — depois que passos anteriores já tinham
acumulado custo real em `costTotal` (faturado pelo CMSaaS, `billed_cost_usd`) — subia com
`partialOutcome` carregando esse custo, que `activities.ts` somava ao acumulado mensal; o laço
então tentava a "próxima tentativa" (`anthropic`), que reconstruía a conversa do ZERO e a
reenviava inteira ao CMSaaS — faturando de novo os passos que a primeira tentativa já tinha
pago. Isso é cobrança duplicada pelo MESMO trabalho, não hipotética: o caminho de código existia
e seria percorrido por qualquer erro definitivo que sobrevivesse ao retry por tentativa. Removido
junto com o laço.

**Conserto** (`activities.ts`, commit `a8e2d54`): `AI_PROVIDERS`/`provider = AI_PROVIDERS[0]`
e o `for (const tentativa of AI_PROVIDERS)` saíram; uma única chamada a `runAgentToolLoop`
(`dry_run` chama `runAgentDryRun`), com `"openai"` como literal inerte (não influencia a
chamada real — ver acima) só para satisfazer a assinatura. Um erro definitivo agora vai direto
para `status: "falha"`, sem repetir a chamada. `commonPatch.provider`/`.model` passam a gravar
`null` explícito, em vez do rótulo que o laço alimentava — mesma decisão já tomada no mesmo dia
para `sistema:ocr-cnpj` (Fase 5, P5-2A, 19/10/2026, ver `05-DECISOES.md`): quando quem escolhe o
par é o CMSaaS, o produto grava `null` em vez de valor inventado. Os consumidores
(`ai-runs.service.ts`, `ai-billing-card.service.ts`) já são null-safe desde a migration 0039 —
confirmado por leitura, nenhum deles pressupõe `provider`/`model` não-nulo.

`PROVIDER_VERIFICATION.anthropic` **não foi marcado como verificado** nesta fase — a remoção do
laço não é a verificação formal que esse flag representa.

`tsc --noEmit` limpo em `infra/temporal`. Testes da ÁREA: `agent-runtime.spec.ts`,
`ai-runtime-fase2.spec.ts`, `ai-agent-run-workflow-failure.spec.ts`,
`agent-catalog-parity.spec.ts` — 4 arquivos, 16 testes, todos verdes. Prova pelo worker
REINICIADO (não por script solto, via HTTPS real em `:3000`): ver `07-PROVA.md`.

## Regressões de observabilidade conhecidas, aceitas pela ETAPA 3C/3D (não corrigidas, documentadas)

A migração trocou "CMCRM escolhe provider/model e fala o dialeto nativo" por "CMCRM manda
`task_type` e o CMSaaS decide" — ganho de simplicidade e de manutenção (duas traduções de
dialeto saíram do CMCRM), com duas perdas reais, medidas, não hipotéticas:

- **Atribuição de provedor/modelo em `ai_runs.provider`/`model` deixou de ser garantida —
  e, desde a ETAPA 3D, deixou de ser gravada.** Antes da ETAPA 3C, o valor gravado era o
  provedor que de fato respondeu (o dialeto da chamada OBRIGAVA o CMSaaS a rotear para aquele
  provedor). Na ETAPA 3C passou a ser só o que `activities.ts` PEDIU (`AI_PROVIDERS`, sempre
  "openai" na prática) — um valor aproximado, sem o CMCRM saber que era aproximado. A ETAPA 3D
  corrigiu a desonestidade, não a observabilidade: o campo agora é `null`, honesto, mas quem
  quiser saber qual par respondeu de verdade só encontra em `ai_proxy_usage_logs`, do lado do
  CMSaaS (outro produto).
- **`tokensCachedInput`/`tokensCacheWrite` ficam sempre em 0** para os 10 agentes — critério
  de aceite da Fase 2 do doc 14 ("o trace mostra cache > 0") deixou de ser observável por este
  caminho, porque `generate-text` não devolve informação de cache (medido, ver `07-PROVA.md`).
  O cache pode continuar acontecendo do lado do CMSaaS — só não é mais visível nem comprovável
  do lado do CMCRM.

Nenhuma das duas foi corrigida nesta fase. Registradas aqui para quem decidir se vale reabrir
atribuição/cache como trabalho próprio. (A terceira perda desta lista, `ai_model_overrides` sem
efeito, foi corrigida — ver item abaixo.)

## `organizations.ai_model_overrides` — REVOGADO pela decisão CM2 (30/11/2026)

**Decisão do dono (30/11/2026): "Quem deve definir o modelo é o CMSaaS. Produto não define modelo."**
O conserto de 20/10/2026 descrito abaixo foi **desfeito de propósito**: `chatComFerramentasViaGateway`
não aceita mais `provider`/`model`, `runAgentToolLoop` não monta mais `modelPin`, o worker não lê
mais a coluna, e `GET/PATCH /ai/org-settings` não expõem nem gravam `modelOverrides` (o campo, se
enviado, dá 400 por `forbidNonWhitelisted`). A coluna `organizations.ai_model_overrides` e a
migration 0039 **permanecem** (sem migration destrutiva): dado já gravado fica sem uso. O CMSaaS
decide por `task_type` (curadoria ou override por instalação). O teste de IA do Billing também
manda só `taskType` (`analise-ia`, do catálogo do CMCRM no CMSaaS) + `prompt`; o DTO não aceita
`provider`/`model`. **Risco registrado:** `model-catalog.ts` continua rotulando e precificando
`ai_runs` com um modelo local, que pode divergir do modelo que a curadoria do CMSaaS usou de fato;
o rótulo correto viria do par devolvido pelo proxy (não feito aqui). A tela de Administração do
CMCRM não tinha campo de modelo (só a API aceitava `modelOverrides`); nada a remover no web.

Histórico do conserto de 20/10/2026 (revogado): título original "sem efeito no chat de agente — CORRIGIDO".

**Medição, não suposição**: a base de desenvolvimento (`cmcrm-dedicated-postgres`, a mesma que
o worker usa) está com **zero organizações** hoje (`select count(*) from organizations` = 0,
estado documentado em `02-DOMINIO.md` — "banco de desenvolvimento vazio de dado de negócio").
Logo, **zero organizações com override ativo**, neste ambiente — produção não foi medida (fora
do mandato deste agente sem aval do dono).

**Era regressão, não "nunca funcionou"**: lido no código do commit anterior à ETAPA 3C
(`git show 32c0627^:production/infra/temporal/src/ai/agent-runtime.ts`), `callOpenAi`/
`callAnthropic` chamavam `enviarPeloGateway(..., spec, ...)`, que repassava a `chatViaGateway`
`{provider, model: spec.model, body}` — `spec.model` é exatamente o resultado de
`resolveModelSpec`, que aplica o override. O par chegava à chamada real. A ETAPA 3C (`32c0627`)
trocou isso por `chatComFerramentasViaGateway(gateway, {taskType, messages, tools})` — sem
`provider`/`model` nenhum — e `resolveModelSpec`/`spec.model` continuaram calculados só para
rotular `ai_runs`/`emptyOutcomeBase`, nunca mais viajando ao CMSaaS. Três commits bem
intencionados (`32c0627`, `a8e2d54`, `37a3125`) tornaram a configuração do admin, entre a
ETAPA 3C e este conserto, inerte sem que nenhum deles tenha mudado `ai_model_overrides` nem a
tela que o grava.

**Conserto, sem tocar no ai-proxy/CMSaaS**: o próprio contrato `generate-text` já aceita
`provider`/`model` opcionais — é o que `gerarTextoViaGateway` (briefing/OCR/PreSales) sempre
mandou. `chatComFerramentasViaGateway` (`packages/ai-gateway/src/gateway.ts`) ganhou os mesmos
dois campos opcionais, só incluídos no corpo quando presentes. `runAgentToolLoop`
(`agent-runtime.ts`) monta `modelPin` a partir de `options.modelOverrides?.[taskType]` — **só**
quando a organização configurou um override para aquele tipo de tarefa — e repassa a `callModel`
→ `chatComFerramentasViaGateway`. Sem override, nada muda: a chamada continua 100% agnóstica,
o CMSaaS decide por `task_type` como hoje. Isto NÃO reabre a escolha de provedor pelo produto
(doc 00 §5) — é a configuração explícita da organização sendo respeitada em vez de
silenciosamente descartada. `ai_runs.provider`/`model` continuam `null` (decisão da ETAPA 3D,
não alterada aqui — são perguntas diferentes: "o par chega à chamada" vs. "o CMCRM rotula a
atribuição").

Confirmado ANTES de editar código, por chamada HTTP real e direta a `POST /api/ai-proxy/
generate-text` (`saasmanager-01`, chave da instalação): o mesmo corpo `{task_type, messages,
tools}` sem `provider`/`model` dá `pair_unresolved` para um `task_type` não curado, e o MESMO
endpoint aceita `provider`/`model` lado a lado com `messages`/`tools` e resolve de fato para o
par pedido (resposta do próprio modelo, Anthropic, se autoidentificando) — contrato já suportado
pela rota viva, nenhuma mudança no CMSaaS necessária.

`chatComFerramentasViaGateway`'s rebuild (`pnpm --filter ai-gateway build`) + `tsc --noEmit`
limpo em `infra/temporal`, `apps/api` e `packages/ai-gateway`. Testes: suíte de `ai-gateway`
(10/10) e da ÁREA em `infra/temporal` (`agent-runtime.spec.ts` — com 2 casos novos, cobrindo
"com override: provider/model viajam no corpo" e "sem override: nenhum dos dois viaja" —,
`ai-runtime-fase2.spec.ts`, `ai-agent-run-workflow-failure.spec.ts`,
`agent-catalog-parity.spec.ts`), 4 arquivos, 18 testes, todos verdes.

**Prova pelo worker REINICIADO** (SIGTERM ao PGID antigo `3197583`, `DRAINING → DRAINED →
STOPPED` confirmado no log; novo grupo `nohup pnpm temporal:worker` a partir de `production/`,
log confirmou `RUNNING` às 10:04:26Z): organização de teste descartável criada via
`POST /organizations/bootstrap` (ambiente já roda com `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=
true`, usado pela própria suíte e2e), override configurado via `PATCH /ai/org-settings`
(`{"raciocinio": {"provider": "anthropic", "model": "claude-opus-5"}}` — base de `raciocinio`
é `openai`/`gpt-5`), e `POST /ai/agents/analise-ia/run` (mode `real`, HTTPS real em `:3000`,
`API_DEV_HTTPS=true`) com um prompt pedindo ao próprio agente que se identificasse. Linha final
de `ai_runs` (runId `20082625-130b-41b0-bf29-f0476021a312`, lida sob RLS real):

```json
{
  "status": "concluido",
  "agent_key": "analise-ia",
  "pricing_source": "proxy",
  "cost_usd": "0.002627",
  "tokens_input": 173,
  "tokens_output": 967,
  "output": {
    "summary": "Em uma frase: fui desenvolvido pela Anthropic e meu modelo é o Claude, aqui operando como o agente de Análise de IA do CMCRM. [...]",
    "blocks": [{"table": {"rows": [["Empresa desenvolvedora", "Anthropic"], ["Modelo de IA", "Claude"]], "columns": ["Item", "Resposta"]}}]
  }
}
```

O próprio modelo, dentro de uma execução real do loop de tool-calling (via `analise-ia`, não um
script isolado), confirma no corpo que respondeu como Anthropic/Claude — o par que o override
pediu, nunca o padrão (`openai`/`gpt-5`) que teria respondido sem ele. Override de teste
desfeito depois (`PATCH /ai/org-settings` com `modelOverrides: null`, confirmado na resposta) e
organização de teste descartável deixada no ambiente de dev (o próprio papel de aplicação,
`cmcrm_app`, não tem `DELETE` em `organizations` — mesma ausência de rota de autoexclusão já
medida no produto; apagar exigiria a credencial de migração, fora do que este agente usa para
dado de teste).


## Enriquecimento da Oportunidade por edital (ADR 0015, 23/09/2026) — parcial

Escrito e com `tsc --noEmit` limpo (`db`, `infra-temporal`): migration
`0086_opportunity_enrichment_suggestions.ts`, `proposeOpportunityEnrichmentActivity`
(`infra/temporal/src/activities.ts`), wiring em `documentProcessingWorkflow`
(`infra/temporal/src/workflows.ts`), `sistema:enriquecimento-edital` em
`catalogo-de-tarefas.ts`. Falta, para a fase ficar completa:

- **Aplicar a migration 0086** — fora do mandato de escrita deste agente ("não pode migrar
  banco"); é ação do dono/veterano.
- **Reiniciar o worker** e validar em execução real contra um documento real — também fora do
  mandato deste agente ("não pode reiniciar serviço"); nunca testado ponta a ponta.
- **Tela de revisão** das sugestões (aceitar/rejeitar por campo, só aí um humano decide se o
  valor entra em `opportunities` ou no rascunho da ficha de PreSales) — não existe hoje; sem ela
  a tabela nova acumula sugestão que ninguém vê.
- ~~**`PresalesService.rascunharFicha`** continua chamando `gpt-4o-mini` direto...~~ **Resolvido
  em 29/10/2026 (obra-f2/c10, ADR 0015 §9):** o modelo fixo já tinha saído do código antes desta
  tarefa (outra frente, migração do ai-proxy); esta tarefa fez `rascunharFicha` ler
  `opportunity_enrichment_suggestions` antes de chamar a IA (precedência `aceito` > `sugerido` >
  vazio) e passou a registrar `ai_run` quando a IA é mesmo chamada. Prova real com duas
  oportunidades (`9ad0c41b...`/com sugestão, delta 0 em `ai_runs`; `e555453a...`/sem sugestão,
  delta 1) em `docs/adr/0015-enriquecimento-oportunidade-por-edital.md` §9.

## Branches locais e remotas ainda não mescladas em `master`

Medido com `git branch -a --no-merged master` em 09/09/2026. Local e remoto (`forge`/`origin`) espelham praticamente o mesmo conjunto:

- `eng/cdc16-f2-cruzamento`, `eng/cdc16-f3-retorno` — integração CMSaaS (CDC 16), fases de cruzamento e retorno de dado.
- `eng/doc19-consumo-de-ia`, `eng/doc19-valor-de-cobranca` — módulo `billing`/governança de custo de IA (doc 19).
- `eng/fase-05-teste-cve-simulado` — teste de vulnerabilidade simulada, fase 5 do plano mestre.
- `fix/container-scan-sbom-artifacts`, `fix/feedback-dono-f01-f04`, `fix/imagem-api-integrations-security` — correções de segurança/imagem e o feedback do dono (ver `06-LICOES.md`).
- `tipografia/escala-unica`, `tls/licenca-por-rota` — trabalho de interface e de licenciamento por rota.

Nenhum destes foi lido em detalhe nesta varredura (leitura de branch alheia está fora do mandato além do que `git branch -a` já expõe publicamente) — o que bloqueia cada um e quem destrava **[não verificado]**, exceto onde a Fase do plano mestre abaixo já documenta a dependência.

## Plano mestre de qualidade/segurança (`docs/engineering-control/00-plano-mestre.md`)

| fase | objetivo | status medido (via `docs/engineering-control/`) | depende de |
|---|---|---|---|
| 1 — Qualidade e limpeza | lint, typecheck, complexidade | **Concluída** 11/08/2026 — 13 achados, 7 corrigidos, 6 aceitos documentados | — |
| 2 — Testes e performance | unit/integração/migração/Temporal, isolamento RLS | **Concluída** 11/08/2026 — 47 testes novos, P2-002 mitigado (ver `06-LICOES.md`) | Fase 1 |
| 3 — Segurança | revisão de código, SAST, SCA, DAST manual | Achados já mapeados (as três vulnerabilidades de `06-LICOES.md`) — execução completa **[não verificado]** se encerrada | Fase 1, Fase 2 parcial |
| 4 — Ameaças | STRIDE, risco de negócio | Orquestrada no plano — **[não verificado]** se executada | Fase 3 |
| 5 — Vulnerabilidade contínua | SAST/SCA automatizado, secret-scan, image-scan | Orquestrada no plano — **[não verificado]** | Fase 1, Fase 4 |
| 6 — Observabilidade | OTel, Sentry/GlitchTip, Prometheus, Grafana, SBOM por release | **Parcialmente em pé**: `infra/observability/docker-compose.yml` já existe e sobe Grafana+Loki+Tempo+Prometheus+GlitchTip (medido em `01-ARQUITETURA.md` §7) — se está em uso contínuo ou só disponível **[não verificado]** | Fase 1, Fase 5 |

Quem destrava as fases 3-6 não está nomeado nos documentos lidos — **[não verificado]**, é uma pergunta em aberto para quem mantiver este pacote.

## Pendências explícitas da migração para autenticação própria (F4, `docs/CMCRM_22_AUTENTICACAO_PROPRIA_v1.0.md`)

- **MFA não entregue** nesta fase — o Keycloak tinha TOTP nativo; a autenticação própria ainda não repõe isso (ver `05-DECISOES.md`).
- **"Esqueci minha senha" por autoatendimento bloqueado** — depende de SMTP configurável por instalação, que ainda não existe; hoje a redefinição é manual, feita por um administrador via `POST /users/:id/redefinir-senha`.
- **Token de sessão em `sessionStorage`, não `HttpOnly`** — registrado como pendência conhecida no próprio documento 22, não como achado desta varredura.

## Débito técnico aberto (qualidade, `06-LICOES.md`)

52 ternários aninhados (24 arquivos), 23 funções acima do limite de complexidade cognitiva (pior caso 88), 31 ocorrências de `react-hooks/set-state-in-effect` (26 arquivos) — nenhum corrigido na Fase 1 além do que já foi aceito como exceção documentada. `ApprovalsService.list()` com N+1 real sob carga — status de correção **[não verificado]** além do que a matriz de achados registrava na data dela.

## TODO/FIXME no código (medido, `01-ARQUITETURA.md` §9)

10 ocorrências, todas de baixo risco aparente pelo texto (nenhuma menciona segurança ou dado sensível):

1. `apps/api/src/modules/ai-analysis/ai-analysis.service.ts` — controle de orçamento/governança de IA ainda incompleto.
2. `apps/api/src/modules/stakeholders/stakeholders.service.ts` — vínculo com `company_people`.
3. `apps/api/src/modules/opportunity-products/opportunity-products.service.ts`.
4. `apps/api/src/modules/presales-inbound/presales-inbound.service.ts` — evento de origem da demanda.
5. `apps/api/src/modules/privacy/privacy.controller.ts` — guard do endpoint deve ser `OrgAdminGuard`.
6. `apps/api/src/main.ts` — endpoint deveria exigir HTTPS.
7. `apps/web/src/shell/Sidebar.tsx` (arquivo removido em 28/11/2026, ver "Limpeza de código morto").
8. `apps/web/src/pages/opportunities/OpportunityDetailPage.test.tsx` — teste incompleto.
9. `apps/web/src/pages/people/PersonDetailPage.tsx` — tratamento de erro.
10. `apps/web/src/pages/leads/LeadDetailPage.tsx` — tratamento de erro.

## Fora do escopo desta varredura, e portanto pendente de verificação futura

- ADR 0004 nunca foi formalmente marcado como superado no próprio arquivo (`docs/adr/0004-...md`) — quem mantém `docs/adr/` deveria adicionar uma nota de supersessão apontando para `docs/CMCRM_22_...` (ver `05-DECISOES.md`).
- Drift de migração 0064-0065, sinalizado pelo nome do branch `eng/fase-04-drift-migrations-0064-0065` — o estado medido hoje (85/85, sem drift) não confirma se esse branch já foi mesclado ou se o drift nunca ocorreu neste ambiente.
- Ambiente de produção real (fora de `cmcrm-dev-01`) não foi medido — todo número de `02-DOMINIO.md` vem de um banco de desenvolvimento vazio de dado de negócio.

## Verificação de coerência tela-vs-infraestrutura na instalação (sugerido, não implementado)

Três achados do mesmo dia (23/09/2026, ver `06-LICOES.md`) têm a MESMA forma: a tela promete um valor e alguma peça de infraestrutura do próprio produto aplica outro, silenciosamente — `WEB_ORIGIN` preso ao IP da LAN, `VITE_API_BASE_URL` com esquema fixo, e o `proxy` sem `client_max_body_size` coerente com o que a tela de Documentos anuncia. Nenhum dos três aparece em desenvolvimento porque o ambiente de desenvolvimento pula a peça que quebra (proxy externo ou ausente, origem sempre `localhost`). Vale um passo de instalação — não implementado nesta entrega — que leia o número que a UI anuncia (hoje cravado em `DocumentsPanel.tsx`/`ImportCompaniesDialog.tsx`, `25 * 1024 * 1024`) e compare contra o que o `proxy` de fato aceita, falhando o roteiro de instalação se divergirem, em vez de descobrir a divergência num cliente real.

**Achado 23/09/2026, quarto caso do mesmo dia (ver `06-LICOES.md`, CMCRM-DEMO-23-09-C)**: o padrão é mais largo do que tela-vs-infraestrutura — é também **serviço-vs-serviço**. `api` e `worker` esperavam compartilhar `/workspace/data` e não compartilhavam nada (`docker-compose.install.yml` sem volume nos dois), e nenhum item do roteiro de instalação até então esperava o workflow de documento terminar, só que o upload devolvesse `2xx`. Corrigido: volume declarado e um passo novo (`INSTALACAO.md` §8 item 7) que faz polling até o documento sair de `processando`. A pendência que fica: uma verificação de instalação mais geral, que não dependa de alguém lembrar de cada par serviço-vs-serviço manualmente — hoje são dois casos conhecidos (documento processado, corpo grande aceito), amanhã pode ser um terceiro que ninguém pensou em testar.

**Achado 23/09/2026, quinto caso do mesmo dia — o próprio item 7 acima achou o par seguinte (ver `06-LICOES.md`, CMCRM-DEMO-23-09-D)**: consertado o volume, o mesmo passo de polling avançou e parou no `scanDocumentActivity`, que dependia de um container ClamAV que nenhum compose (nem o de instalação, nem o canônico de desenvolvimento) jamais declarava, chamado via `docker cp`/`docker exec` — exigindo do `worker` o CLI do Docker E o socket do host, um privilégio que controla a máquina inteira para varrer um PDF. Corrigido: serviço `clamav` novo no compose, mecanismo trocado para `clamd` por TCP (`clamav-network-scan.ts`), sem Docker nenhum do lado do `worker`. **Isto confirma a lição do achado anterior, não é coincidência**: uma verificação de ponta a ponta (o item 7) achou DOIS defeitos em sequência na mesma cadeia, cada um escondendo o próximo — reforça que vale a verificação de instalação mais geral já pedida acima, e não só para o par documento↔storage: qualquer dependência externa do `worker` (hoje: Postgres, Temporal, storage, ClamAV) que nenhum smoke-test de infraestrutura cubra individualmente.

**Achado 23/09/2026, sexto caso do mesmo dia, reportado pelo dono (ver `06-LICOES.md`, CMCRM-DEMO-23-09-E)**: `enderecoDeRetorno()` usava `WEB_ORIGIN` inteiro como se fosse uma URL só quando `CRM_PUBLIC_BASE_URL` faltava — na demonstração, com CORS configurado para três origens, o PreSales gravou as três coladas por vírgula como endereço de retorno e descartou todo evento de proposta aprovada, em silêncio. Corrigido no repositório: só a primeira origem sai do fallback, o resultado é validado como URL única, e um valor malformado barra a criação da demanda com erro visível em vez de viajar. **Pendência que fica, fora do escopo do conserto** (a instalação de demonstração, 192.168.3.190, tem apresentação marcada e não pode ser tocada): o `crm_pair_keys.callback_base_url` já gravado errado lá continua errado até alguém repetir o pareamento manualmente depois da apresentação — o conserto no código não corrige retroativamente o que já foi persistido do outro lado.

## Enriquecimento de Oportunidade cobre só `risks` (situação cadastral irregular) — 23/09/2026

O mapeamento integral do CNPJ (`06-LICOES.md`, achado do dono 23/09/2026) passou a propor `risks`
em `opportunity_enrichment_suggestions` quando a situação cadastral da empresa é irregular. Os
outros três campos citados pelo dono como "que hoje ninguém preenche" — `expected_close_date`,
`probability`, `outcome_reason` — continuam **sem nenhuma fonte automática**: nem o CNPJ nem o
quadro societário sustentam um palpite honesto sobre data de fechamento, probabilidade ou motivo
de resultado. Propor algo aqui sem sinal real violaria a mesma disciplina de evidência que o
produto já aplica em outros agentes de IA (`propose_suggestion`/`no_action`, ver `06-LICOES.md`
caso do e-mail de webmail público). Pendente: uma fonte de sinal real para esses três campos
(histórico de oportunidades semelhantes, edital lido pelo PreSales via ADR 0015, ou similar) antes
de qualquer sugestão automática ser adicionada — não implementar um palpite só para preencher a
lacuna.

Também pendente, por decisão deliberada e não relaxamento de regra: sócio do `qsa` vira candidato
a stakeholder (`company_people`, `link_type = 'socio'`), nunca `opportunity_stakeholders`
diretamente — a confirmação continua exigindo o clique real do vendedor
(`StakeholdersService.confirm`, migration 0079). Quem quiser medir "cobertura de stakeholders"
incluindo candidatos ainda não confirmados precisa somar as duas fontes; hoje nenhum KPI faz isso.

## Tabs vira variante única em pílula (tarefa A1, doc 19) — contrato pronto para A3/A4, 28/09/2026

`packages/design-system/src/components/Tabs/Tabs.tsx` perdeu a prop `variant` ("underline"/"dock"):
decisão do dono de estilo único, pílula com lâmpada deslizante (`motion`, `layoutId`), lista com
`overflow-x-auto` e triggers `flex-shrink-0` (11-12 abas em Oportunidade/Relatórios estouram
1280px). `value`/`onValueChange` (modo controlado, usado por `ReportsPage` e
`AdminAiUsagePage`) e `icon`/`hideLabelVisually` ficaram intactos. Prop nova, `fillHeight?:
boolean` (padrão `false`): quando `true`, Root/List/Content viram coluna flex com `min-h-0`
para o `TabsContent` ativo herdar altura do painel pai e rolar dentro dele — existe para a tarefa
A4 (Comunicações, hoje fora do componente por causa disso).

Única página já ajustada nesta entrega: `CompanyDetailPage.tsx` (só tinha a linha `variant="dock"`
removida — era a única consumidora do variant morto). **Pendente, tarefa A3**: as 9 telas
inconsistentes continuam com o visual antigo até serem migradas para o componente novo; nenhuma
delas quebra hoje porque nenhuma passava `variant` explicitamente além de `CompanyDetailPage`.
**Pendente, tarefa A4**: consumir `fillHeight` em Comunicações.

## `PageHeader` sai das telas de lista/painel — ordem do dono, 29/09/2026 (em andamento)

Ordem do dono, verbatim: "primeira coisa, em todas as telas que tiverem isso remova, é
redundante, a area de trabalho é uma area nobre". Medição que motivou: em `/app/today`, "Meu
Dia" aparecia 3× na mesma tela (item ativo do `TopNav`, `pageTitle` da `Topbar`, `<h1>` do
`PageHeader`) — o bloco de título (`packages/design-system/src/components/PageHeader/
PageHeader.tsx`) ocupava ~50px e empurrava o conteúdo real para y≈194 num `<main>` que começa em
112. Das **16 telas** que usam `PageHeader`, só **13 são de lista/painel** (título repete o nome
da rota) e entram nesta remoção; as **3 de detalhe** (`CompanyDetailPage`, `OpportunityDetailPage`,
`EconomicGroupDetailPage` — reconhecíveis por passarem `eyebrow`, ex. `eyebrow="Empresa"`) **não
mudam**: ali o título é o nome do registro, não da rota, e não é redundante. `PageHeader`
continua existindo no design system, só de uso restrito às 3 telas de detalhe.

Mecanismo novo, `apps/web/src/shell/PageChromeContext.tsx`: um `PageChromeProvider` (montado uma
vez por `AppShellLayout`) guarda um *external store* (não `useState` de contexto) — subtítulo e
ações publicados por uma página não re-renderizam `AppShellLayout`/`<Outlet />`, só a `Topbar`,
que assina via `useSyncExternalStore`. Isto evita o loop óbvio de um `Provider` cujo valor muda a
cada publicação (a página republica no próximo render, que o `Provider` causou, ad infinitum).
Cada tela chama `usePageChrome({ subtitle, actions })`; a `Topbar` (`apps/web/src/shell/
Topbar.tsx`) passou a renderizar o subtítulo ao lado de `pageTitle` (separador "·", trunca com
reticências) e as ações à esquerda do bloco "Criar/usuário" — que **nunca** cede espaço; quem
cede é o subtítulo, depois a busca. Provado em 1850px (subtítulo e ações cabem inteiros) e em
950px de estresse (subtítulo trunca, "Criar"/ações continuam inteiros, sem quebrar em duas
linhas).

Efeito colateral de teste: como as ações migraram da árvore da própria página para a `Topbar`
(fora do que um teste de unidade da página sozinha renderiza), testes que clicavam num botão de
ação via `render(<Página />)` direto param de encontrá-lo. Criado `apps/web/src/shell/
renderWithPageChrome.tsx` — envolve a página num `PageChromeProvider` + um `ChromeSlot` mínimo
que só existe para o botão ter onde aparecer no DOM do teste, sem montar o shell inteiro.
`TodayPage.test.tsx` foi o primeiro a migrar para ele; as 5 asserções que usavam `getByText("Meu
Dia")` como sinal de "carregou" viraram `getByText("Central de pendências")` (texto que não saiu
da própria página); a asserção que checava `getByRole("heading", { name: "Meu Dia" })` no estado
de erro foi removida — a garantia de "a tela continua identificável mesmo sem dado" passou a ser
estrutural (a `Topbar` do shell nunca desmonta quando a página falha), não mais algo que
`TodayPage` sozinha prova.

**Feito:** mecanismo completo + piloto (`TodayPage.tsx`) + mais 7 telas migradas nesta entrega —
`AdminLayout.tsx` (cobre de uma vez todas as ~20 sub-páginas de Administração, já que o
`PageHeader` ali era renderizado pelo layout compartilhado, não por cada página), `CompaniesPage`,
`LeadsPage`, `MeetingsPage`, `MessagesPage`, `MyAccountPage`, `OpportunitiesPage`. Todas provadas
no navegador: `<main>` começa em y=112 (era 194 antes da Fase 1 do doc 19), zero `h1` dentro de
`<main>`, nenhuma ação perdida (contagem/estado de carregamento no subtítulo preservados —
"Carregando…", "N registros/leads/reuniões/negócios" — e todo botão que estava no bloco de título
está hoje na `Topbar`). `CompaniesPage` e `OpportunitiesPage` (as de barra mais cheia) também
provadas em 1280px: uma linha só, sem overflow horizontal, nenhuma ação escondida. `npm run
typecheck` e `npm run test` (148/148) limpos em `apps/web` com as 7 novas.

**Pendente:** as 5 telas restantes, fora deste escopo — `PatternsCatalogPage` (2 ocorrências, uma
é o próprio exemplo do catálogo — não confundir com o card de exemplo de `eyebrow="Empresa"`, que
é documentação do padrão e não deve virar exemplo de remoção), `PeoplePage`, `PipelinePage` (2
ocorrências, uma no estado de erro), `ReportsPage`, `TasksPage`.

**Achado crítico, 29/09/2026 (mecanismo, não desta entrega — já valia para o piloto `TodayPage`
antes dela) — zero `h1` em toda rota migrada.** `PageHeader.title` era, por desenho, "sempre o
`h1` da rota" (comentário do próprio componente). Removê-lo das 8 telas já migradas (piloto + as
7 desta entrega) e não pôr nada em seu lugar deixou **nenhum `h1` em lugar nenhum do documento**
nessas rotas — medido no navegador (`document.querySelectorAll('h1').length === 0`) em
`/app/today`, `/app/companies`, `/app/leads`, `/app/meetings`, `/app/my-account`,
`/app/opportunities` e `/app/admin/organization`. `Topbar.tsx` mostra `pageTitle` como `<span>`,
não `<h1>`. Isto quebra um invariante que o PRÓPRIO código já declarava antes desta fase —
`apps/web/src/shell/IntegrationGate.tsx` comenta, sobre seu próprio `<h1>`: "toda outra tela do
shell expõe um `h1`" — e quebra de forma mensurável e determinística a suíte real de e2e
(`e2e/tests/navigation-and-responsiveness.spec.ts`, teste "todas as rotas reais do App Shell e de
Administração carregam sem crash", que roda `expect(page.locator("h1")).toBeVisible()` em TODAS
as `APP_LIST_ROUTES`/`ADMIN_ROUTES`, cobrindo `/app/today`, `/app/companies`, `/app/leads`,
`/app/meetings` e as rotas de admin já migradas hoje; e `e2e/tests/phase3-admin-integrations-
and-tiers.spec.ts:156`, mesma asserção) — não rodada nesta entrega (não há credencial de e2e
neste mandato além do bootstrap manual usado para a prova visual), mas o defeito é estrutural e
determinístico, não uma suposição. **Não corrigido aqui**: o conserto é no mecanismo compartilhado
(`Topbar.tsx`/`PageChromeContext.tsx`), usado tanto pelo piloto já commitado (`6c214cc`) quanto
pelas 5 telas restantes de outro contrato — decidir SE o `h1` volta como o próprio `pageTitle` da
`Topbar` (e o que isso faz às 3 telas de detalhe, que já têm o seu próprio `h1` via `PageHeader` —
duplicaria) ou como um `h1` visualmente oculto por página é uma decisão de arquitetura do
mecanismo, não desta tarefa de migrar 7 telas ao padrão já definido. Fica como pendência
bloqueante para quem fechar a Fase.

## Alerta Dependabot `js-yaml` (production) — RESOLVIDO em 03/10/2026 (3a rodada)

Historico: ordem do dono em 30/09/2026 era subir `js-yaml` para 5.4.1; testado, quebrou
`pnpm --filter contracts run codegen` (`@redocly/openapi-core@1.34.18` so fala `js-yaml` 4.x) e
foi revertido para `>=4.3.1` sem teto — commit `4c74fdb`. Esse override sem teto e quem deixou o
`codegen` quebrado em `master`: o override nunca teve teto de major e ja tinha deslizado sozinho
para `js-yaml@5.2.3`/`5.3.0` (via `@nestjs/swagger` e `depcheck`), fora da faixa 4.x que o
`@redocly/openapi-core` exige.

Medido em 03/10/2026: a faixa vulneravel do alerta Dependabot e `>=5.0.0 <=5.4.0` - a linha 4.x
nao e afetada. Posto o teto `<5.0.0` no override de `production/pnpm-workspace.yaml` (mesmo
padrao que o workspace da validação do Gate E (`pnpm-workspace.yaml`) ja tinha desde 08/08/2026). Resultado: lock resolve
`js-yaml@4.3.2` unico, o alerta fecha, e `codegen` volta a rodar - os dois de uma vez. Confirmado
com `pnpm --filter contracts run codegen` rodando com sucesso contra a API real.

## Alertas Dependabot `fastify` (production, 5 alertas: 4 altos, 1 médio) — RESOLVIDO em 03/10/2026

O lock já resolvia `fastify@5.12.5` único (override em `pnpm-workspace.yaml:78`), mas
`apps/api/package.json` ainda declarava o pino exato `5.12.1` — faixa vulnerável segundo o
Dependabot, que abre alerta contra o manifesto mesmo quando o lock resolve versão boa. Corrigido
trocando o pino para `5.12.5`, espelhando o override; `pnpm install` confirmou o lock já
consistente (specifier/version `5.12.5` nos dois pontos do importer `apps/api`). Pino exato
mantido de propósito (não convertido para faixa `^5.12.5`): existe por unicidade —
`@fastify/multipart` e `@nestjs/platform-fastify` puxam versões diferentes e duas cópias de
`fastify` quebram o `tsc`. `pnpm --filter api run typecheck` limpo confirma cópia única;
`apps/web` (149/149) e design-system (138/138) seguem verdes.

**Suíte de teste da API continua bloqueada neste host** (`cmcrm-dev-01`), causa de infraestrutura
e não desta mudança: `test/setup.ts` exige Postgres de teste dedicado na porta 5546 (cluster
separado do Postgres de dev, que roda em 5648) e esse cluster não sobe neste host — toda a suíte
falha com `ECONNREFUSED 127.0.0.1:5546` já na primeira linha. Fora do mandato deste agente tentar
consertar ou usar `sudo` para investigar; registrado aqui para quem destravar o host.

## Alerta Dependabot `braces` (production) — RESOLVIDO em 06/10/2026 (remoção de dependência não usada)

Ordem do dono: "remover o depcheck". Medido antes de agir: restava 1 alerta Dependabot aberto no
CMCRM, `braces@3.0.3` (alta, faixa `<=3.0.3`, **sem versão corrigida publicada** — não havia para
onde subir). Caminho: `braces <- micromatch@4.0.8 <- findup-sync@5.0.0 <- depcheck@1.4.7`.
`depcheck` estava declarado em `production/package.json` como devDependency e não era invocado
por nenhum script do `package.json`, workflow (`.github/`, `.forgejo/`) ou script
(`scripts/`, `docs/`) — conferido antes da remoção.

Removida a linha `depcheck` do `package.json` e reinstalado; o `pnpm install` arrastou a saída
de 50 pacotes transitivos (todos exclusivos de `depcheck`), fechando o alerta — `braces` não
aparece mais em `pnpm-lock.yaml`. `apps/web` (149/149), design-system (138/138) e
`pnpm run typecheck` (workspace completo) seguem verdes. Commit `a1c568c`, enviado a `forge` e
`origin` (GitHub mostrou o alerta ainda em cache na resposta do push; o Dependabot reprocessa de
forma assíncrona).

## `apps/web` oscilou para 121/149 durante a varredura de 06/10/2026 — falso alarme, causa foi corrida com sessão concorrente, não a mudança do AppArmor

Ao destravar a suíte de teste da API (AppArmor, ver `06-LICOES.md`), medi também `apps/web` e
`design-system` como critério de aceite. Na primeira passada, `apps/web` apareceu em 121/149
(28 falhas, `TypeError: ... reading 'useId'` em `Tabs.tsx`, rastro de pilha apontando para uma
cópia de React do node_modules da validação do Gate E). Investigado antes de reportar como pendência real:
não é efeito desta entrega (`git diff` só tocou `packages/db/docker-compose.test.yml`; `tsc
--noEmit` do workspace inteiro limpo) — outra sessão estava, no mesmo checkout e ao mesmo tempo,
fechando alertas Dependabot (`seroval`, depois `proxy-addr`, `smol-toml`, `fast-copy`,
`@fastify/busboy`; commit `50c2b49` apareceu no `git log` entre uma rodada de teste e outra, com
mais `pnpm-lock.yaml`/`pnpm-workspace.yaml` ainda sendo escritos). A falha bateu num `node_modules`
em reinstalação no meio da corrida. **Re-executado depois**: `apps/web` voltou a **149/149**,
limpo. `design-system` (138/138) nunca oscilou. Nada a consertar — registrado só como lembrete:
checkout de desenvolvimento é compartilhado entre sessões/leads, uma corrida de teste pode pegar
`node_modules` a meio caminho de outra sessão instalando dependência; se acontecer de novo,
reexecutar antes de abrir incidente.

## Alertas Dependabot `seroval`, `proxy-addr`, `smol-toml`, `fast-copy`, `@fastify/busboy` — RESOLVIDO em 06/10/2026 (5a rodada, 9 alertas, 2 críticos)

`seroval` tinha dois avisos abertos ao mesmo tempo: crítico (`>=0.12.0 <=1.6.0`, `production`
estava em `1.6.2`) e alto (`<=1.6.2`), os dois corrigidos juntos em `1.6.3`. `proxy-addr`
crítico na validação do Gate E (`2.0.7`, corrige em `2.0.8`). `smol-toml`, `fast-copy` e
`@fastify/busboy` médios em `production`, cada um corrigido no primeiro patch publicado.
Nenhum dos cinco é dependência direta de `package.json` algum — todos transitivos, com faixa
do pai já larga o bastante para o alvo (`pnpm update <pkg>@<alvo>` não pega nada que não esteja
declarado direto); corrigido por override em `pnpm-workspace.yaml`, um por pacote, cada um
depois de confirmar com `pnpm why` que só havia uma versão resolvida na árvore (sem isso, override
cria segunda cópia em vez de corrigir a única).

`seroval` foi fixado em `"1.6.3"` exato, não `">=1.6.3"`: testado sem teto, o pnpm resolveu
`1.6.8` (última publicada) e isso quebrou de verdade — `apps/web`
`src/pages/today/TodayPage.test.tsx` caiu para 3/7 (`Invalid hook call` dentro de
`<FunnelChart>`), confirmado contra um `git worktree` limpo no mesmo commit (a suíte só passa
sem o override, ou com ele pinado em `1.6.3`). Não investigado qual versão entre `1.6.4` e
`1.6.8` introduziu a regressão — só que `1.6.3` fecha os dois CVEs sem ela. `apps/web`
(149/149) e `design-system` (138/138) confirmados verdes depois do pin exato. Commits
`50c2b49` (críticos) e `6897679` (médios).

`source-map-js` (2 alertas ALTOS, `production` e a validação do Gate E, alvo `1.2.2`) fica de fora **de
propósito** — não é defeito, é bloqueio de política: `1.2.2` foi publicada em 30/09/2026, 6 dias
antes desta medição; `minimumReleaseAge: 10080` (7 dias) em ambos os `pnpm-workspace.yaml`
recusa instalar versão publicada há menos tempo que isso, e essa é exatamente a política —
impedir que um pacote recém-publicado (possível alvo de ataque de cadeia de suprimentos) entre
antes de passar por um período de observação. Não acrescentado a `minimumReleaseAgeExclude`,
não afrouxado `minimumReleaseAge`: afrouxar a política é decisão do dono, e aqui seria
desnecessário — a janela de 7 dias fecha sozinha em 07/10/2026. Os 2 alertas continuam abertos
até lá.

## `infra/temporal/internal-ca.crt` ganha a raiz 2026 ao lado da antiga — 06/10/2026

`internal-ca.crt` tinha só a raiz antiga (`CN = Infra Interna Root CA`, fingerprint
`A1:FE:B7:...:AC:90:A2`); o CMSaaS (`.102`) já assina com a raiz nova (`CN = Infra Interna Root
CA 2026`, fingerprint `3C:C4:8B:...:A2:9C:64:9A`, publicada em
`https://192.168.3.102/pki/infra-interna-root-ca.crt`), e é este arquivo que o
`NODE_EXTRA_CA_CERTS` da API aponta — o Node não usa o depósito do sistema. **Acrescentada, não
substituída**: o arquivo também serve Temporal, `worker.env` e os scripts de dev da API, e
trocar uma raiz pela outra consertaria um lado só, em silêncio. Confirmado fingerprint
(`openssl x509 -noout -fingerprint -sha256`) antes de acrescentar, backup do arquivo original
guardado ao lado (`internal-ca.crt.bak.20261006`). Depois da mudança: arquivo com 2 certificados
(`grep -c "BEGIN CERTIFICATE"` → 2), as duas raízes aparecem no `openssl pkcs7 -print_certs`, e
`curl --cacert internal-ca.crt https://saasmanager-01/api/ready` devolve `HTTP 200`,
`ssl_verify_result=0`.

## Comando perdido em silêncio na falha de assinatura — alinhar ao padrão já usado para mensagem — pendência aberta em 08/10/2026

Em `infra/temporal/src/platform/cmsaas-client.ts`, `verifyCommandsSignature` falha fechada
(nenhum comando é registrado, executado ou confirmado sem assinatura válida) — mas, diferente
do que o comentário antigo dizia, **não há reenvio**. O CMSaaS (`fleet-manager`,
`server/routes/heartbeat.ts`) marca o comando `delivered` no instante do envio (~linha 906),
não da confirmação, e só busca comandos `pending` (~linha 762); um comando entregue numa
rodada em que a assinatura falha some para sempre, sem ack, sem reenvio, sem registro local. A
recuperação hoje depende de intervenção manual (ver `06-LICOES.md`, achado de 08/10/2026).

O mesmo arquivo já tem o padrão certo para esse formato de entrega única:
`verifyMessagesSignature` persiste a mensagem com o veredito junto e nunca descarta por falha
de assinatura, porque recusar destruiria o dado para sempre. Comando tem a mesma propriedade
(entrega marcada no envio, não na confirmação) e hoje faz o oposto — descarta em vez de
persistir. A pendência é aplicar a comando o mesmo padrão já usado para mensagem: persistir o
comando com o veredito da assinatura, nunca executar o não verificado, e decidir do lado de
quem chama (como já se faz para mensagem) o que fazer com o veredito negativo. **Decisão do
dono, não deste código** — o desenho novo, se aprovado, vai em contrato próprio; esta entrega
só corrigiu o comentário que descrevia errado o comportamento atual.

## Reentrega de comando do CMSaaS ainda não publicada — o CMCRM já está pronto do lado dele, 10/10/2026

O contrato 2/2 da idempotência de comando por `cmsaas_command_id` (ver `docs/adr/0013-integracao-cmsaas.md`,
§2.13.1, commits `19122f3` e `4b7fb57`) está implementado e testado (21/21) no `heartbeat-inbox.ts`
do CMCRM: reentrega de comando com desfecho terminal não reexecuta, `em_execucao` só reexecuta com
carimbo ausente ou mais velho que 60 minutos, e o ack leva `{status, reason}`. **O CMSaaS ainda não
publica a reentrega em si** — passar o heartbeat a devolver `pending` e `delivered` não vencidos a
cada rodada é mudança do lado de lá, e a decisão registrada é esperar os **3 clientes** do CMSaaS
estarem prontos no ambiente de desenvolvimento antes de publicar; o CMCRM é um desses três e agora
está pronto. Nenhum prazo foi dado para quando os outros dois ficam prontos nem para a publicação em
si. Até lá, o caminho novo em `heartbeat-inbox.ts` não é exercitado por reentrega real — só pelos
testes.

## Dois testes fechados sem pendência nova — commit `fa8b168`, 18/10/2026

`infra/temporal/test/imap-sync-real.spec.ts`: os 2 casos contra Greenmail real
(`ECONNREFUSED 127.0.0.1:13143`, já registrado acima como falta de container de mail neste
host, não regressão) passam a sondar a porta antes de rodar e pular com o motivo nomeado
(host, porta, Greenmail ausente) em vez de falhar em vermelho sem dizer por quê.

`e2e/tests/phase3-admin-integrations-and-tiers.spec.ts`: o bloco que afirmava
`GET /api/ai/credentials` sempre listar `openai`/`anthropic` exercitava endpoint removido na
Fase 4 do doc 14 (D11/D17) — a escolha de provedor saiu do CMCRM. Por decisão do dono, não foi
reescrito para afirmar "2 provedores" (reinscreveria capacidade que não deve existir); foi
substituído por uma asserção de que a rota responde 404, provando a remoção em vez de deixar
capacidade removida como não testada.

## Retry entre provedores do proxy (P4) não cobre par enviado pelo consumidor — achado de medição, P3 onda 3/3, 18/10/2026

Medido com chamada real contra `saasmanager-01` (ver `docs/05-DECISOES.md`, seção da onda 3):
quando o CONSUMIDOR manda `provider`/`model` explícitos e o provedor falha de forma definitiva
(modelo inexistente), o retry entre provedores do ai-proxy **não** tenta um segundo provedor —
só há "para onde cair" quando é a própria curadoria quem escolheu o par. Isso bloqueia a remoção
do laço de fallback local do CMCRM (`PROVIDER_FALLBACK_ORDER`/`providerChain` em
`infra/temporal/src/ai/model-catalog.ts:271-274`, o laço `for (const tentativa of AI_PROVIDERS)`
em `infra/temporal/src/activities.ts:2063`) enquanto `ocr-cnpj` e o agente `qualidade-crm` (ver
item 1 da mesma onda) continuarem mandando o par. **Atualização, P3 onda 4/4, 18/10/2026:**
`enriquecimento-edital` saiu desta lista — a curadoria do CMSaaS passou a ter par para a
tarefa e o call site (`infra/temporal/src/documents/opportunity-enrichment.ts:88`) parou de
mandar `provider`/`model` (ver `docs/05-DECISOES.md`, seção da onda 4); restam dois, não três.
Dois caminhos possíveis para a próxima fase, nenhum decidido: (1) o retry do CMSaaS aprender a
trocar também de modelo, não só de provedor, quando o consumidor fixou um par; ou (2) resolver
os impedimentos que ainda obrigam estes dois call sites a mandar o par (corpo em dialeto fixo
para OCR; `qualidade-crm` resolvendo para um modelo que não aceita `tools` em Chat Completions)
para então poder remover o laço local.

**Atualização, Fase 4 K-V3, 19/10/2026:** medição mais fina separou os dois itens que este achado tratava como um bloco só. `PROVIDER_FALLBACK_ORDER`/`providerChain` (`model-catalog.ts:271-274`) nunca teve um único chamador em todo o repositório — não era parte do laço de resiliência, era código morto, nunca ligado a ele. Removido (`model-catalog.ts`, ver `docs/05-DECISOES.md`). O laço real — `AI_PROVIDERS` (`activities.ts:2031`) e o `for (const tentativa of AI_PROVIDERS)` que o percorre (`activities.ts:2090`) — continua intacto: é ele, sozinho, que cobre `ocr-cnpj`, `qualidade-crm` e o chat de agente enquanto o retry de P4 não aprender a trocar de modelo. A pendência em si (os dois caminhos acima) não muda.

## `sistema:explicacao-pontuacao-lead` aguarda par (provider, model) da curadoria do CMSaaS — 19/10/2026

Tarefa nova declarada no catálogo (Fase 4, K-E2, `docs/05-DECISOES.md`, mesma data). Medido direto
contra `saasmanager-01` de desenvolvimento: `generate-text` para esta `task_type` devolve
`{"codigo":"pair_unresolved","httpStatus":400}` — a curadoria do CMSaaS ainda não gravou um par
para ela, mesmo padrão já visto em `sistema:enriquecimento-edital` antes da onda 4 de P3 (ver
seção da onda 4 em `docs/05-DECISOES.md`). Enquanto isso não muda, o botão "Por que esta
pontuação?" sempre devolve o estado de indisponibilidade (mensagem legível, nenhum cache gravado).
Não depende de nenhuma mudança no CMCRM — é a curadoria do lado de lá que precisa rodar.

## `no-useless-assignment` — 4 ocorrências reais em `infra/temporal`, fechada em 19/10/2026 (P5-R3)

Pendência aberta em 19/10/2026 (P5-R2) e fechada no mesmo dia (P5-R3), com o veto a
`agent-runtime.ts` levantado pelo dono porque nenhuma outra tarefa desta obra converte o chat de
agente (exigiria o proxy ganhar conversa multi-turno, outro escopo). As 4 ocorrências eram o
MESMO padrão: `let x = <valor-inicial>` seguido de um `try { x = ... } catch { x = <outro-valor>
}` que sempre reatribui `x` nos dois ramos antes do primeiro uso — o valor inicial nunca é lido,
só mascarava a falta de inicialização aos olhos de quem lê. Conserto: remover o inicializador
(`let x: T;`), deixando o TypeScript provar a atribuição definitiva pelos dois ramos do
try/catch — nenhuma mudança de comportamento, confirmado por `tsc --noEmit` limpo e pelos testes
da área (20 testes, 5 arquivos) verdes:

- `infra/temporal/src/ai/agent-runtime.ts:1202` (`input`, montagem de `tool_use` para a
  Anthropic) — removido o inicializador.
- `infra/temporal/src/documents/opportunity-enrichment.ts:99` (`bruto`, parse da resposta do
  gateway) — removido o inicializador.
- `infra/temporal/src/presales/port-client.ts:83` (`corpo`, parse da resposta HTTP do PreSales)
  — removido o inicializador.
- `infra/temporal/src/workflows.ts:848` (`remoteStatus`, reconciliação pós-entrega de demanda)
  — removido o inicializador.

`npx eslint infra/temporal` depois do conserto: 0 ocorrências de `no-useless-assignment` (84
problemas restantes, todos pré-existentes e fora do escopo desta tarefa — complexidade
cognitiva, template literal aninhado, `any`, etc.). Por mexer sob `infra/temporal/src/` (worker
sem `tsx watch`), o worker foi reiniciado por inteiro: grupo antigo (PGID 2092647, 7 processos,
terminado por SIGTERM ao grupo — nunca `pkill -f` por linha de comando) deu lugar ao grupo novo
(PGID 2123584), `Worker state changed → RUNNING` e `worker pronto, aguardando tasks` em
`/home/sakae/logs/dev-worker.log` depois do restart, sem erro. Detalhe completo da decisão em
`docs/05-DECISOES.md`, entrada "Fase 5 do fechamento pós-vistoria — P5-R3", 19/10/2026.

## Worker do Temporal em memória segue com o código ANTIGO do rollup de hardware até o reinício coordenado — aberta 22/10/2026

A correção do defeito de `hardware_samples_hourly` (ver `05-DECISOES.md`, entrada "MANUT-20261022
Onda 4") mudou `infra/temporal/src/activities.ts`, mas o worker do Temporal já estava vivo em
memória (`src/worker.ts`, rodando desde 20/10) e não foi reiniciado — reinício de serviço saiu
desta frente por decisão do contrato que autorizou a correção, agendado numa onda única
coordenada por outro executor. Até esse reinício acontecer, o `schedule` horário real
(`cmcrm-hardware-rollup`) continua chamando a versão antiga da função em memória — sem o
`try/catch` por bucket nem (indiretamente) qualquer benefício da migration de tipo, já que a
função antiga nem chega a tentar de novo um bucket que falhou antes. O reprocessamento do
acumulado (652 buckets, 29.103 amostras) foi feito por script separado, direto no banco, sem
depender do worker — então o buraco histórico já está fechado independente deste reinício. O que
falta é só o worker passar a rodar o código novo para o rollup horário ROTINEIRO (daqui para
frente) não voltar a travar numa futura média não-inteira de outra coluna.

Ação: nenhuma por este contrato (reinício não autorizado aqui). Quem executar a onda de reinício
coordenada deve confirmar, depois de reiniciar `cmcrm-dev-01`, que o worker voltou e que
`hardware_samples` não volta a acumular além dos 7 dias de retenção.

## Role `cmcrm_app` com senha dessincronizada do `api.env` em `cmcrm-dev-01` — 500 estável em qualquer rota autenticada da API que toque o banco, aberta 27/10/2026 (MANUT-20261022/CMCRM-PAIR)

Medido: `pair/verify` com a chave real do par devolve `500 {"statusCode":500,"message":"Erro interno do servidor"}` — estável, não intermitente (reproduzido 4 vezes seguidas). Sem chave, continua `401` correto (esse caminho nunca toca o banco, ver `pair-key-verifier.service.ts::verificar`). O log do container `cmcrm-dedicated-api` no momento da chamada mostra a causa exata, dentro de `PairKeyVerifierService.instalacaoLocal`:

```
password authentication failed for user "cmcrm_app"
  at ... PostgresDriver.acquireConnection ...
  at async PairKeyVerifierService.instalacaoLocal (.../pair-key-verifier.service.js:111:23)
  at async PairKeyVerifierService.verificar (.../pair-key-verifier.service.js:135:28)
```

Confirmado que não é falha de rede/timeout: um `pg.Client` novo, criado DENTRO do próprio container `cmcrm-dedicated-api` com a mesma `APP_DATABASE_URL` do processo, reproduz o mesmo erro na hora. E confirmado que a senha do `api.env` não é "errada em geral" — testada por `psql` via `127.0.0.1` dentro do container `cmcrm-dedicated-postgres` ela AUTENTICA, mas só porque `pg_hba.conf` tem `host all all 127.0.0.1/32 trust` (sem checar senha); pelo caminho real (rede do compose, `scram-sha-256`), a mesma senha é rejeitada. Ou seja: a role `cmcrm_app` no Postgres tem hoje uma senha diferente da que está em `api.env`.

Linha do tempo pelo log do Postgres: as falhas começam exatamente em `2026-10-27 14:03:19 UTC` — o mesmo segundo em que `cmcrm-dedicated-postgres` (14:02:19) e `cmcrm-dedicated-api` (14:03:00) foram recriados, provavelmente por um `docker compose up -d` mais amplo de outra frente do mesmo dia. 1.115 ocorrências desde então até agora. Isso não é exclusivo do pareamento: **qualquer** rota autenticada da API que precise do Kysely/`APP_DATABASE_URL` está quebrada do mesmo jeito desde as 14:03 de hoje — o pareamento só foi a primeira a ser medida.

O próprio produto já tem o mecanismo de reparo — `packages/db/scripts/bootstrap-roles.ts`: com `--set-passwords` (`pnpm --filter db run roles:set-passwords`; sem a flag ele não troca senha de role que já tem senha), ele roda `ALTER ROLE cmcrm_app WITH PASSWORD <a de APP_DATABASE_URL>`, sincronizando-a de novo com o `.env`. Não foi executado aqui porque faz exatamente o que este contrato proíbe — mexer em credencial de produto já existente — e a pool da API, se tiver conexões vivas de antes, pode também precisar reconectar, o que também não foi tentado (reinício de serviço, idem proibido). **GATE, não tentativa**: medido e localizado, não corrigido.

**Ação pendente**: quem tiver autorização de credencial roda `bootstrap-roles.ts --set-passwords` (ou `ALTER ROLE` equivalente) com a senha atual de `api.env` contra `cmcrm-dedicated-postgres` — `MIGRATOR_DATABASE_URL`/`cmcrm_admin` autentica normalmente hoje, só `cmcrm_app` está dessincronizada — e confirma que a pool da API já volta a funcionar sem reinício (o pool do Node reconecta a cada query; só precisa de reinício se alguma conexão antiga ficar presa, o que deve ser conferido depois do `ALTER ROLE`).

**Teste que fecha**: `curl -H "X-Pair-Key: <chave real>" http://127.0.0.1:3200/api/external/presales/v1/pair/verify` devolvendo corpo com `installation_id`/`organizations` (200), não `{"statusCode":500,...}`.

## `TEMPORAL_ADDRESS` ausente em `infra/dedicated/api.env` no `cmcrm-dev-01` — upload de documento (e toda feature da API que inicia workflow) devolve 500, aberta 28/10/2026 (obra-f1/c1)

Medido tentando provar de ponta a ponta o enriquecimento de oportunidade por edital (ADR 0015):
upload real de um PDF pela rota `POST /api/documents?opportunityId=<uuid>`, autenticado como
usuário real do dev, devolveu `500 {"statusCode":500,"message":"Erro interno do servidor"}`. O
log do container `cmcrm-dedicated-api` no momento mostra a causa exata:

```
Error: Failed to connect before the deadline
    at checkState (.../@grpc/grpc-js/src/client.ts:177:18)
```

Todo cliente Temporal deste `api` (`documents-temporal-client.service.ts` e os outros nove
módulos com o mesmo padrão — billing, cnpj-enrichment, presales, meetings, ai-agents, privacy,
integrations, opportunity-messaging, readai) resolve o endereço assim:
`process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233"`. `docker exec cmcrm-dedicated-api printenv`
confirma que `TEMPORAL_ADDRESS` **não existe** no ambiente do container — cai no default
`127.0.0.1:7233`, que dentro do namespace de rede do próprio container `api` não tem nada
escutando (o Temporal real está no container `cmcrm-dedicated-temporal`, acessível pela rede do
compose só em `temporal:7233`). `worker.env` TEM a linha (`TEMPORAL_ADDRESS=temporal:7233`);
`api.env` nunca teve.

Confirmado que não é intermitente: o mesmo upload, repetido depois de me afastar da rota HTTP
(ver próxima entrada), falha sempre da mesma forma enquanto a variável estiver ausente. Não é
caso de credencial (regra deste contrato que proíbe tocar) — é uma variável de endereço de
serviço interno ao compose, ausente de um arquivo (`api.env`) que já é gitignored e não tem
template versionado equivalente ao `shared.env.example` (que só lista `APP_DATABASE_URL`).

**Ação não tomada aqui**: acrescentar `TEMPORAL_ADDRESS=temporal:7233` a `api.env` (ou, mais
corretamente, mover para `shared.env` — o valor é o MESMO exigido por `worker.env`, mesmo
raciocínio de menor privilégio que já moveu `APP_DATABASE_URL` para lá) exige recriar o
container `api` (`docker compose up -d --no-deps api`) para o processo ler a variável nova —
reinício de serviço, fora do mandato deste agente.

**Teste que fecha**: `curl -X POST ".../api/documents?opportunityId=<uuid>" -F "file=@edital.pdf"`
autenticado devolvendo `2xx` com o `id` do documento, e o workflow `document-processing-<id>`
aparecendo em execução no Temporal (UI em `127.0.0.1:8183` ou `temporal workflow show`) em vez de
nunca ser iniciado.

**Precedente**: 23/09/2026 já foi encontrado um achado do mesmo formato (ver `06-LICOES.md`,
achado "Path traversal..." / linha 84) — "nenhuma verificação existente exercitava o caminho
documento→worker até o fim", lá por volume de storage não compartilhado entre `api`/`worker` na
demo. Este é o mesmo padrão recorrente, peça diferente: o caminho completo (upload real →
workflow real) continua sem nenhum teste de instalação que o exercite neste ambiente, e cada vez
que alguém o tenta de verdade aparece uma peça nova faltando.

## `saasmanager-01` (CMSaaS, nome Tailscale/MagicDNS) não resolve por DNS dentro dos containers `api`/`worker` em `cmcrm-dev-01` — quebra embeddings e, por consequência, qualquer enriquecimento por IA do pipeline de documento, aberta 28/10/2026 (obra-f1/c1)

Depurado contornando a pendência anterior (iniciei o workflow real `documentProcessingWorkflow`
direto via `@temporalio/client`, mesmo `taskQueue`/`workflowId` que `api` usaria, sem reiniciar
nenhum container, só para medir o worker de ponta a ponta com um documento real). `scanDocumentActivity`
e `extractAndChunkDocumentActivity` completaram normalmente; `embedDocumentChunksActivity` falhou
nas 3 tentativas e o documento terminou `status: 'falha'`, `scan_verdict: 'error'`. O log do
worker mostra a causa exata:

```
GatewayIndisponivelError: A IA está indisponível: não foi possível falar com o CMSaaS.
Tente novamente em instantes. (causa: fetch failed)
    at chamar (.../packages/ai-gateway/dist/gateway.js:134:19)
    at async embedDocumentChunksActivity (infra/temporal/src/activities.ts:956:23)
```

`CMSAAS_BASE_URL=https://saasmanager-01` no ambiente do worker (valor confirmado, chave só —
nunca a `CMSAAS_INSTALLATION_API_KEY` ao lado dela, que é segredo). Dentro do container
`cmcrm-dedicated-worker`, `getent hosts saasmanager-01` não devolve nada — o resolver do
container é só o DNS embutido do Docker mais os servidores da LAN (`/etc/resolv.conf`:
`nameserver 127.0.0.11`, `ExtServers: [host(192.168.3.220) host(192.168.3.210)]`), sem acesso ao
MagicDNS do Tailscale. No HOST `cmcrm-dev-01` (fora do container), `saasmanager-01` resolve
normalmente por Tailscale (`tailscale status` mostra o peer com IP `100.x.x.x`) — é exatamente
por isso que processos antigos rodando DIRETO no host (os dois órfãos parados nesta mesma
entrega, ver `05-DECISOES.md`/retorno deste contrato) conseguiam falar com o CMSaaS e o container
não consegue: a rede do Docker Compose não herda a resolução Tailscale do host, e nenhum
`extra_hosts` compensa isso aqui. `docker-compose.yml` deste repositório não tem nenhuma entrada
`extra_hosts` hoje (`grep -n extra_hosts` vazio).

**Mesma causa-raiz já corrigida uma vez, em outro ambiente**: `06-LICOES.md` (achado
27/10/2026) documenta exatamente este sintoma para `cmcrm-demo-01` (lá, `cmsaas-demo-01.
tail7af88b.ts.net`, não resolvido dentro de `api`/`worker` da demo) e o próprio registro já
avisa: "se outro peer novo precisar ser alcançado por nome no futuro, o mesmo sintoma deve se
repetir até alguém com autorização de infraestrutura investigar o host" — é o que aconteceu
aqui, no dev, com `saasmanager-01`. O contorno lá foi `extra_hosts` no compose mapeando o FQDN
para o IP Tailscale fixo do peer (não IP de LAN, por doutrina da casa).

**Ação não tomada aqui**: acrescentar `extra_hosts` (`saasmanager-01:<IP Tailscale do peer>`,
mesmo IP que `tailscale status` já mostra no host) a `api`/`worker` em
`infra/dedicated/docker-compose.yml` e recriar os dois containers — reinício/recriação de
serviço, fora do mandato deste agente. É também, possivelmente, decisão de infraestrutura mais
ampla (por que o Compose deste host nunca herdou resolução Tailscale, diferente do host em si),
não só um `extra_hosts` pontual — mesma pendência residual que `06-LICOES.md` já registra para a
demo.

**Consequência direta para a Tarefa C1 (ADR 0015)**: com este bloqueio ativo,
`proposeOpportunityEnrichmentActivity` nunca é alcançada por um upload real — o documento já
falha na etapa de embeddings, antes de chegar à etapa de persistência que habilitaria a
tentativa de enriquecimento (o `try/catch` que protege o enriquecimento, em
`infra/temporal/src/workflows.ts`, só envolve a chamada de enriquecimento em si; uma falha
ANTES dela, na etapa de embeddings, segue o caminho de erro normal do workflow e marca o
documento `falha` sem chegar lá). Isso explica, sem precisar de nenhuma outra causa, por que
`opportunity_enrichment_suggestions` e `ai_runs` (tarefa `enriquecimento-edital`) estão vazias
hoje: nenhum documento real com `opportunity_id` jamais completou o pipeline nos containers
dedicados deste host.

**Teste que fecha**: depois do `extra_hosts` e da recriação, repetir o upload real de um edital
(rota normal da API) e ver `documents.status` terminar `processado` com `embedded_chunks > 0`, e
então uma linha nova em `ai_runs` (`agent_key` iniciando com `enriquecimento-edital` ou
equivalente) — só nesse ponto fica provado (ou refutado) se a ACTIVITY de enriquecimento em si
tem algum defeito próprio, pergunta que esta entrega não conseguiu alcançar porque o bloqueio é
anterior a ela.

**Atualização e achado novo, 29/10/2026 (tarefa C2)**: a frase "estão vazias hoje" acima já
ficou desatualizada no mesmo dia em que foi escrita — mais tarde em 28/10, outra tentativa
contornou os dois bloqueios chamando a activity direto (sem workflow) e gerou 5 sugestões reais
para `opportunity_id 9ad0c41b-08b9-4135-909c-2d405f13200f`; confirmado hoje por `SELECT` direto,
a tabela NÃO está mais vazia. Isso não fecha esta pendência (os dois bloqueios de infraestrutura
continuam abertos para o caminho NORMAL — upload real pela API — que é o único que importa para
quem usa o produto).

**Achado novo, um nível abaixo**: o sintoma de DNS não é só dos containers. No próprio HOST
`cmcrm-dev-01`, `getent hosts saasmanager-01.tail7af88b.ts.net` também devolve vazio — o
resolver padrão do host não enxerga o MagicDNS do Tailscale, mesmo com `tailscale status`
mostrando o peer alcançável (`100.123.127.33`, `idle`). Isto contradiz a frase da ADR 0015 §8
("No HOST... `saasmanager-01` resolve normalmente por Tailscale") — ou essa medição valia para
outro momento, ou não foi feita com `getent hosts` direto. O stub DNS do próprio Tailscale
(`100.100.100.100`) resolve o nome imediatamente quando consultado direto (confirmado por
`dns.resolve4`/`curl --resolve`) — o host tem o cliente Tailscale rodando e sabe o peer, só não
está configurado para CONSULTAR o MagicDNS por padrão (`/etc/resolv.conf` não aponta para o
stub). Mesma causa-raiz, mesmo padrão já registrado 2x na memória deste produto
(`cmcrm-demo-01`/`cmsaas-demo-01`, achado de 27/10; containers deste mesmo host, achado de
28/10) — terceira ocorrência, agora no host em si. **Ação não tomada aqui** (infraestrutura de
rede do host, fora do mandato de um lead de produto): apontar `/etc/resolv.conf` (ou o
equivalente de `systemd-resolved`) para `100.100.100.100` resolveria os três casos de uma vez
(host, e por herança os containers que usam a rede do host — os que usam rede isolada do
Compose continuam precisando de `extra_hosts` separado). Contorno usado nesta tarefa, só para a
prova de ponta a ponta de C2, de escopo de PROCESSO (nunca editado `/etc/resolv.conf`/
`/etc/hosts`, que são infraestrutura compartilhada com os outros agentes rodando neste mesmo
host agora): um script de uso único interceptou `dns.lookup()` só para este hostname,
resolvendo via `100.100.100.100` e repassando qualquer outro host ao resolver original — ver
`docs/07-PROVA.md`, entrada "C2".

## Prova viva da rota nova de C5 (`approved-bom`, estado vazio) não concluída — senha de teste parece desatualizada (28/10/2026, CDEV) — RESOLVIDO em 29/10/2026 (TAREFA ZP1)

`admin@cmcrm-dev.test` com a senha em `/tmp/cmcrm-dev-provavisual.senha` (dev, `sakae`, 600)
devolveu `401 e-mail ou senha inválidos` em `POST /auth/login` — testado sem expor o valor
(lido só por variável de ambiente no próprio host, nunca em argv/arquivo/retorno). Antes disso a
mesma conta/arquivo era usada com sucesso por outras entregas (ver `07-PROVA.md`, várias
entradas login real com a conta de referência); algo mudou a senha dela ou invalidou a
sessão entre essas entregas e agora. Sem essa credencial não é possível pegar, pelo CORPO, o
estado vazio (Nenhuma proposta aprovada ainda) de `GET /opportunity-products/approved-bom`
para a oportunidade `1f65b994-ae4f-40d1-9cce-d24cf8bd3561` — só o código HTTP ficou provado
(`401` por falta de login, não mais `404`, confirmando que a rota nova existe no deploy atual).

**Resolvido**: senha de `admin@cmcrm-dev.test` redefinida pelo mecanismo do produto
(`production/apps/api/scripts/f4-senha-do-master.ts`, o mesmo caminho que
`AuthService.definirSenha`/`UsersTeamsService.redefinirSenha` usam pela API, sem precisar de
sessão aberta). Nova senha só em `/home/sakae/.obra-f2/admin-dev.senha` (dev, `sakae`, 600) —
`/tmp/cmcrm-dev-provavisual.senha` ficou obsoleto, não foi atualizado. Provado: `POST
/auth/login` → `200`, `GET /session` → `200` com `user.email` igual à conta. A prova viva
pendente de C5 (estado vazio de `approved-bom`) volta a ser possível com a credencial nova;
não foi reexecutada nesta tarefa — o escopo de ZP1 era destravar a conta, não repetir a prova
de C5.

## U-INT-01-cmcrm/INT-024 (QA E2E 08/11/2026): chave pública Ed25519 do CMSaaS continua só no build, não em runtime — lacuna decisiva devolvida ao `agent-master`, não implementada

O contrato f1-cmcrm1-a (fase 1 do plano de correção do QA E2E) pedia, para a unidade
U-INT-01-cmcrm/INT-024, "espelhar FLEET-105 do PreSales: chave por configuração (env/arquivo)
com o literal atual como padrão" para `CMSAAS_LICENSE_PUBLIC_KEY`
(`infra/temporal/src/platform/cmsaas-client.ts:115`), citando autorização do dono
D-LICENCA-FONTE (08/11/2026) como o que atravessaria, só para esta chave, a proibição de
19/09/2026 de ler essa chave de `process.env`.

**Não implementado.** O próprio repositório já documenta, em detalhe e com teste de regressão
nomeado (`infra/temporal/test/cmsaas-license-public-key.spec.ts`, comentário extenso em
`infra/dedicated/README-build.md` seção "Por que a chave pública do CMSaaS é ARG de build, não
configuração de deploy"), POR QUE ler essa chave em runtime (env OU arquivo montado — o mandato
do próprio README trata os dois como o mesmo risco, "quem controla a configuração do host do
cliente") reabre exatamente o ataque que a correção de 19/09/2026 fechou: quem controla a
instalação do cliente poderia apontar `CMSAAS_LICENSE_PUBLIC_KEY` para um par de chaves
próprio e fazer uma licença forjada verificar, liberando módulo pago sem pagar. Isso é
literalmente "afrouxar guarda de segurança / contornar gate" — categoria que o mandato deste
executor marca como não atravessável por nenhuma autorização citada em contrato, por mais real
que ela seja: a instrução é parar e devolver ao `agent-master`, não implementar.

**O que já existe e cobre a parte legítima do pedido**: o mecanismo de "chave configurável por
ambiente, com o literal de produção como padrão" JÁ EXISTE, só que fixado em tempo de BUILD, não
de runtime — `infra/dedicated/Dockerfile.worker` (ARG `CMSAAS_LICENSE_PUBLIC_KEY`, `sed` sobre o
arquivo fonte) e `infra/dedicated/build.sh` (`CMSAAS_LICENSE_PUBLIC_KEY_DEFAULT` = o literal de
produção; `CMSAAS_LICENSE_PUBLIC_KEY="<chave do CMSaaS de destino>" ./build.sh` gera uma imagem
`cmcrm-worker` separada por ambiente). Se a demo (`cmcrm-demo-01`) está recebendo licença de um
CMSaaS que assina com outro par de chaves (sintoma relatado em INT-024: "módulo ligado no
CMSaaS não chega ao CMCRM nem com heartbeat forçado"), o caminho que NÃO reabre a vulnerabilidade
é reconstruir a imagem do worker da demo com `--build-arg CMSAAS_LICENSE_PUBLIC_KEY=<chave
pública do CMSaaS demo>` — ação de build/deploy, fora do mandato deste contrato (dev-only, "não
toque na demo") e fora do mandato deste executor (é o `adm-rede` quem publica imagem/reinicia
serviço).
**Recomendação para o dono/agent-master**: (1) confirmar se D-LICENCA-FONTE pretendia mesmo
configurabilidade em RUNTIME (reabrindo o risco descrito acima, de olhos abertos) ou se o
objetivo — "cada ambiente verifica com a chave do seu próprio CMSaaS" — já está satisfeito pelo
mecanismo de build-arg existente, faltando só o `adm-rede` reconstruir a imagem da demo com a
chave certa; (2) se for mesmo runtime, a decisão explícita de reabrir essa vulnerabilidade
específica precisa vir do dono direto para o executor (ou para quem reescrever
`CMSAAS_LICENSE_PUBLIC_KEY_DEFAULT`/o literal), não repassada por contrato, pela cláusula do
próprio mandato que marca "afrouxar guarda de segurança" como não transponível por autorização
citada em terceiro nível.
**O que esta entrega fez, mesmo sem a configurabilidade**: a parte de DERIVAÇÃO de status
(verificada + validade, nunca "Ativa" se vencida ou não verificada) do mesmo achado INT-007 foi
implementada — ver `06-LICOES.md`, entrada "`license_status` exibido era o literal gravado".
Isso já faz a tela de Subscrição parar de mentir quando a verificação falha (mostra "Não
verificada"/"Vencida" em vez de "Ativa"), independente de qual chave está configurada no build.

**Item B do contrato f1-cmcrm1-c (08/11/2026)**: pediu, sem reabrir a configurabilidade em
runtime (continua recusada pelo motivo acima), o teste que faltava em
`infra/temporal/test/cmsaas-license-public-key.spec.ts` — a prova inversa do 1º caso já
existente: uma licença assinada pela privada de um par GERADO NO TESTE não verifica contra o
literal padrão real (módulo sem cópia, sem troca), deixando explícito que "a chave que o build
fixa" é o único par que uma licença precisa casar, e que gerar qualquer outro par no teste não
cola por acidente. Os 3 casos pré-existentes (chave do build verifica, chave diferente não,
`process.env` não muda o resultado) continuam verdes sem alteração.

## `POST /ai/agents/:agentKey/run` pode escapar do bloqueio de `read_only` quando o `actionType` já foi promovido para automático — lacuna observada no fechamento de INT-022/INT-023 — RESOLVIDO em 08/11/2026 (Item A, contrato f1-cmcrm1-c, qa-f1-cmcrm-t1)

`LicenseEnforcementGuard` (ver `06-LICOES.md`, entrada do `block_mode`) isenta `/ai*` da
negação de escrita em `read_only` (D-PROXY-IA-SUSPENSA: "a IA continua"), com uma exceção
explícita: as duas rotas de execução automática do `ai-autonomy`
(`/ai/autonomy/automatic-executions` e `/ai/autonomy/internal/automatic-executions`), que
seguem a regra geral porque ali a IA está fazendo, sozinha, a mesma escrita de negócio que um
usuário faria à mão.

**O que não foi coberto**: `POST /ai/agents/:agentKey/run` (`ai-agents.controller.ts`) também
está sob `/ai*` e por isso também fica isento em `read_only` — mas o agente disparado por essa
rota pode, internamente, resolver para o MESMO modo "automático" (`AiAutomaticActionService
.resolveExecutionMode`, a mesma função que o gatilho do worker consulta) quando o `actionType`
já foi promovido pelo dono, e produzir o mesmo efeito de escrita de negócio sem aprovação — só
chegando lá por outra porta HTTP. O guard decide por PATH + MÉTODO; não tem como, hoje, saber
que um `POST` que entrou como "rodar agente" vai sair como "executar ação automática" sem
acoplar-se ao resultado de `resolveExecutionMode()`, que só o serviço sabe depois de já ter
decidido.

**Por que não foi fechado nesta entrega**: nem INT-022 nem INT-023 (os achados deste contrato)
nomeiam `ai-agents.controller.ts`; fechar a lacuna com precisão exigiria o guard consultar
`AiAutomaticActionService` antes de decidir — acoplamento de um guard HTTP genérico a uma
regra de negócio de um módulo específico, mudança maior que o que as duas unidades pediram.

**Recomendação para o dono/agent-master**: decidir se vale abrir uma unidade própria para isto
(ex. mover a decisão "automático × proposto" para ANTES do guard, ou fazer
`AiAgentsController.run` consultar o guard/serviço de licença explicitamente antes de invocar
o agente quando o `actionType` já está promovido) ou se o risco residual é aceitável — hoje só
se materializa quando as duas condições coincidem: instalação em `read_only` E o `actionType`
daquele agente já promovido para automático pelo dono da organização.

**Como foi fechada (Item A do contrato f1-cmcrm1-c, 08/11/2026)**: em vez de acoplar o guard
HTTP genérico à regra de negócio de um módulo (a opção descartada acima), a checagem de
`block_mode` passou para DENTRO de `AiAutomaticActionService.resolveExecutionMode` — o único
ponto que o worker (`POST .../internal/automatic-executions`) E a tela (`POST
.../automatic-executions`) já consultavam para "isto é automático?". A consulta de
`block_mode` (`getEffectiveBlockMode`, extraída para `platform-operations/license-block-mode.ts`
e agora compartilhada com `LicenseEnforcementGuard`, que usava a mesma lógica duplicada)
acontece ANTES de checar a promoção do dono: `read_only`/`full_lockout` sempre devolvem
`"aprovacao"`, qualquer que seja `ai_agent_settings.auto_action_types`. Isso fecha a lacuna
pela PORTA pela qual o efeito de escrita de fato acontece — não importa por qual rota HTTP a
decisão foi alcançada (`/ai/agents/:agentKey/run`, o endpoint humano ou o gatilho do worker),
porque todas passam por `resolveExecutionMode()` antes de qualquer escrita real. Teste:
`apps/api/test/integration/automatic-action-license.spec.ts` — `read_only` e `full_lockout`
com o `actionType` já promovido (`listAutomaticActionTypes` simulado) resolvem para
`"aprovacao"`; sem bloqueio, o mesmo `actionType` promovido resolve para `"automatico"`
(prova de que o stub de promoção era real).

## `applied_license.verified_at` do heartbeat sai sempre `null` — falta coluna `license_verified_at` (ou equivalente) em `platform_installation_status` — U-INT-03-cmcrm/INT-025, 08/11/2026 (qa-f1-cmcrm-t1) — RESOLVIDO em 08/11/2026 (Item B, contrato f1-cmcrm1b-b, qa-f1-cmcrm-t1b, migration 0095)

O contrato aditivo do heartbeat (acordado entre as trilhas CMCRM e CMSaaS, 08/11/2026 — ver
`06-LICOES.md`, entrada "Heartbeat era de mão única para licença") pede `applied_license.
verified_at` como ISO 8601 da ÚLTIMA VERIFICAÇÃO BEM-SUCEDIDA. `platform_installation_status`
(migration 0014) não tem coluna nenhuma que grave ESTE instante especificamente.

**Por que não dá para aproximar com uma coluna já existente**: `last_heartbeat_at`
(`upsertPlatformInstallationStatus`, `infra/temporal/src/activities.ts`) avança em TODA
tentativa de heartbeat, verificada ou não — inclusive quando o HTTP falha antes de chegar a
verificar assinatura nenhuma. Usá-la como `verified_at` reportaria uma verificação mais
recente do que a real sempre que (a) um heartbeat alcançar o CMSaaS mas a assinatura NÃO
verificar (resposta de erro, par de chaves divergente), ou (b) a instalação ficar sem rede
entre duas verificações boas (o relógio de `last_heartbeat_at` não andaria, mas também não
corrigiria o viés já acumulado antes da falha). Mandar um "quando verificou" errado é pior do
que não mandar — é exatamente a mentira que D-LICENCA-FONTE (08/11/2026) existe para evitar
do outro lado (tela de Subscrição).

**Por que não foi implementado nesta entrega**: exigiria migration nova (`license_verified_at
timestamptz`, escrita em `upsertPlatformInstallationStatus` só quando `licenseVerified` for
`true` nesta rodada). O próprio contrato f1-cmcrm1-c proíbe este executor de criar migration
("NÃO edite... e NÃO crie migration; se precisar de uma, devolva") — a faixa de migrations
desta fase é da trilha `qa-f1-cmcrm-t1b`.

**O que esta entrega fez, mesmo sem a coluna**: `verified`/`status`/`block_mode`/`modules`/
`valid_until` do `applied_license` — os cinco campos que o critério de aceite deste contrato
exige testar — estão implementados e testados
(`infra/temporal/test/heartbeat-applied-license.spec.ts`). Só `verified_at` fica `null` em
TODO heartbeat até a coluna existir; o campo continua presente no corpo (contrato cumprido na
forma), só sem o valor real.

**Recomendação para o dono/agent-master**: se o lado CMSaaS (produto distinto, trilha
separada) depender de `verified_at` para a tela "aguardando confirmação"/"não aplicado",
abrir unidade própria (migration `license_verified_at` em `platform_installation_status` +
escrita em `runCmsaasHeartbeat` + leitura em `montarLicencaAplicada`) na trilha que tem
mandato de migration (`qa-f1-cmcrm-t1b` ou uma fase seguinte). Até lá, o lado CMSaaS pode
inferir "aplicado recentemente" por `verified: true` + a presença do campo no heartbeat mais
recente, sem precisar do instante exato.

## U-CRMB-22 (CMCRM-050) — Campo personalizado/automação: COMPLETO (ondas 1-4, agregação de relatório e coluna/filtro na lista) — 09/11/2026 (qa-f3-cmcrm-t1a, onda 4, FECHO e QA F3 sessão final)

Dono, 09/11/2026: o U-CRMB-22 inteiro é feito na F3, em 4 ondas (a 4ª depois do merge das 3
trilhas, na branch `qa-f3-cmcrm-final`). Onda 1 — migrations 0110-0112,
`CustomFieldDefinitionsService`/`CustomFieldValuesService`, import CSV de Empresas com
`custom:<key>`, entrada em `tenant-export.ts`. Onda 2 — migrations 0113-0114,
`AutomationRulesService`/`enqueueAutomationRuns`/avaliador de condição,
`infra/temporal/src/automations/` (sweep + 3 ações internas), tipo/validador de
`custom:<field_id>` em `report-metrics.ts`. Onda 3 — migration 0115 (abre o
`action_type` para `enviar_email`/`chamar_webhook`), as 2 ações externas (host-guard, HMAC,
teto por organização/minuto), `GET /automation-rules/:id/runs` (histórico), telas
`AdminCustomFieldsPage`/`AdminAutomationsPage`. **Onda 4 (esta entrega, sessão final da F3)**
— GANCHOS reais de `enqueueAutomationRuns`/`setManyCustomFieldsOnCreate` no `create()`/
`update()`/`moveStage()` das 4 entidades (dentro da mesma transação da escrita), filtro de
lista por campo personalizado parametrizado na API das 4 entidades
(`?customFieldId=&customFieldValue=`), telas `CustomFieldsSection.tsx` (shared) nos 4
`Create*Dialog.tsx` e nas 4 páginas de detalhe. Também nesta entrega:
U-CRMB-22-VISIBILIDADE (achado de segurança da onda 1) — `CustomFieldValuesService` passou a
reusar o recorte de visibilidade de `opportunity`/`lead`. Ver `05-DECISOES.md` para o que foi
decidido e implementado em cada onda (entrada da onda 4 inclui a decisão de arquitetura sobre
por que `setManyCustomFieldsOnCreate` é função solta, não método, para não fechar um ciclo de
dependência entre `CustomFieldValuesService` e `OpportunitiesService`/`LeadsService`).

**RESOLVIDA (U-CRMB-22-LISTA, QA F3 sessão final, dono 09/11/2026)**:
- **Coluna/filtro de campo personalizado na TABELA de lista** (`CompaniesPage.tsx`/
  `PeoplePage.tsx`/`LeadsPage.tsx`/`OpportunitiesPage.tsx`) — a proibição que bloqueou esta
  mesma unidade no FECHO (`ff0b04ae`) era de uma onda anterior ("1b está nelas agora"); o
  contrato desta sessão da QA F3 corrigiu o engano e tornou esta sessão a ÚNICA escritora de
  `custom-fields/*`, `automations/*` e das 4 telas de lista. COLUNA: `loadCustomFieldListColumns`
  (função pura, `custom-field-write.ts` — mesmo motivo de `setManyCustomFieldsOnCreate` não ser
  método: `CustomFieldValuesService` já depende de `OpportunitiesService`/`LeadsService`, que
  não podem injetar a classe de volta sem fechar um ciclo real) roda NA MESMA trx que o
  `list()` de cada entidade já tem aberta — uma consulta de definições `show_in_list` + uma
  consulta de valores para o LOTE inteiro de `entityIds` da página, nunca N por linha — e
  embute o resultado em `row.customFields: Record<fieldDefinitionId, string>` (valor já
  formatado em label, mesma regra de `loadActiveValueLabelsForEntities`, FECHO). FILTRO: o
  `?customFieldId=&customFieldValue=` da onda 4 já existia pronto nos 4 `list()`; os 4 clients
  (`api/companies.ts`/`people.ts`/`leads.ts`/`opportunities.ts`) e as 4 páginas só precisavam
  de quem os chamasse. UI: uma coluna por definição `showInList` (`ColumnDef` dinâmico,
  `header: definition.label`) e um seletor de definição + `CustomFieldFilterValueInput`
  (`CustomFieldsSection.tsx`, novo — mesmo widget por `fieldType` do formulário/detalhe,
  fronteira sempre `string`) quando a definição marca `showInFilter`. Prova: diff + `tsc`
  limpo de `apps/api` e `apps/web` (prova visual é do agent-master).
- **Depois do merge das 3 trilhas da F3** (decisão do agent-master, 09/11/2026, "um escritor
  por arquivo") — RESOLVIDO na onda 4: os GANCHOS de disparo nas 4 entidades
  (`companies/people/leads/opportunities.service.ts` chamando `enqueueAutomationRuns` em
  registro criado/mudança de etapa/mudança de campo), o filtro de lista por campo
  personalizado na API das 4 entidades, e as telas de formulário/detalhe de campo
  personalizado nas 4 entidades — todos entregues e testados (ver `05-DECISOES.md`, entrada
  da onda 4).
- **Agregação da dimensão `custom:<field_id>` em relatório — RESOLVIDA no FECHO (09/11/2026,
  sessão final da F3)**: `CreateReportDefinitionDto.dimension` passou a aceitar
  `custom:<uuid>` (`IsReportDimension`); `ReportDefinitionsService.validate()`/`execute()`
  roteiam a dimensão para `AnalyticsService.distributionByCustomField()` (nova, só para a
  métrica `pipeline_value` — decisão de escopo, as demais métricas agregam por contagem/taxa
  de fechamento, não por soma de valor aberto), que valida o id contra as definições ATIVAS
  da organização da requisição via `CustomFieldValuesService.loadActiveValueLabelsForEntities`
  (nova, nunca interpola o id em SQL, recusa 400 em vez de distribuição vazia quando o id é de
  outra organização/entidade/está inativo). Prova: `test/integration/
  report-custom-field-dimension.spec.ts`.
  **CMCRM-F4-010 (achado da F4, 10/11/2026, qa-f4-cmcrm-e2e-b): a API já aceitava desde a F3,
  mas a tela "Relatório manual" nunca ofereceu a opção** — `ManualReportsPanel.tsx` listava só
  as 4 dimensões nativas de `pipeline_value` (etapa/origem/equipe/vendedor). `ReportDimension`
  (api/report-definitions.ts) ganhou a variante `custom:${string}` ao lado das nativas
  (`NativeReportDimension`); o seletor de Dimensão passa a incluir uma opção por campo
  personalizado ATIVO de Oportunidade (`useCustomFieldDefinitions("opportunity")`) quando a
  métrica é `pipeline_value`, e `reportDimensionLabel()` resolve o rótulo tanto no seletor
  quanto na lista de relatórios já salvos (um salvo pode ter `dimension: "custom:<id>"`).
  Prova: `pnpm --filter web typecheck`/`eslint` limpos; sem teste unitário próprio desta tela
  para estender, e o e2e (`report-definitions.spec.ts`) não assert a nenhum rótulo de
  dimensão que esta mudança tocasse.
- **CMCRM-F4-010, metade NÃO corrigida (achado da F4): exportação (CSV) por campo
  personalizado**. O achado pedia "campo personalizado na EXPORTAÇÃO (CSV dos 4 cadastros)" —
  mas a varredura desta sessão não achou NENHUM botão/endpoint de exportação para
  Empresas/Pessoas/Leads/Oportunidades (só IMPORT existe, e só para Empresas, ver abaixo).
  Adicionar uma coluna de campo personalizado a uma exportação que não existe é construir a
  exportação inteira para as 4 entidades — funcionalidade nova, não ajuste de uma já
  existente, fora do orçamento de risco desta entrega. Fica pendente, para contrato próprio.
- **Fora de qualquer onda desta unidade, decisão do dono registrada em `05-DECISOES.md`**:
  campo personalizado visível para agente de IA (`account-facts.service.ts`,
  `copilot-scoped-tools.ts`) — NÃO entra na v1; import CSV de Pessoas/Leads/Oportunidades
  (hoje só Empresas tem import real) — só Empresas ganhou `custom:<key>`.
- **U-CRMB-22-VISIBILIDADE, medição**: `company`/`person` não têm recorte de visibilidade por
  dono/equipe nenhum hoje (`CompaniesService.findById`/`PeopleService.findById` não recebem
  `viewerEmail`) — não é lacuna desta correção, é o estado real do produto; se o dono decidir
  criar recorte para as duas, o valor de campo personalizado delas precisará da mesma correção
  que esta unidade já aplicou a `opportunity`/`lead`.
- **Migrations aplicadas no Postgres de dev**: 0110-0118 estão aplicadas no Postgres real do
  dev desde o fechamento da F2 (`23b6dc08`) — migrations renumeradas na integração. O texto
  anterior desta entrada ("0110-0116 existem só como arquivo") descrevia o estado de uma
  branch de trilha (`qa-f3-cmcrm-t1a`) antes da integração, já superado; corrigido na QA F3
  fix2 (09/11/2026) para não ficar desatualizado.

## `EXPECTED_MIGRATIONS = 99` em `apps/api/test/migrations/migrate-lifecycle.spec.ts` — RESOLVIDO (09/11/2026, qa-f3-cmcrm-t1a)

Achado na onda 1 (ver entrada anterior desta mesma seção, mantida acima por histórico), e
decidido pelo agent-master: trocado por contagem DINÂMICA dos arquivos de
`packages/db/migrations/`, mesma lógica de `tenant-export-completeness.spec.ts` (consulta o
estado real em vez de uma segunda lista à mão) — agora as 3 sessões da F3 podem acrescentar
migration sem quebrar este teste. Prova: `up()`/`down()` reais de 105 migrations (103 + as
0113/0114 desta onda), 2/2 — ver `05-DECISOES.md`.

A suspeita de causa comum com `organizations-bootstrap.spec.ts` ("no result") NÃO reproduziu:
medido contra o master `7509ee1` limpo (arquivo isolado e junto com todo `test/integration/`),
`organizations-bootstrap.spec.ts` passou 4/4 nos dois casos. Detalhe e hipótese revisada em
`05-DECISOES.md` (entrada da onda 2) — fica para a F4 (que roda a suíte `apps/api` completa,
coisa que esta unidade não podia fazer) confirmar se a contagem dinâmica também resolveu
aquele sintoma por efeito colateral.

`health-readiness.spec.ts` (200 esperado, 503 recebido) REPRODUZIU no master limpo e foi
corrigido nesta unidade — era ambiente de teste (Temporal não escuta na porta default dentro
do processo de teste), não banco. Ver `05-DECISOES.md`.
recente, sem precisar do instante exato.

## `CreateTaskDto.origin` aceitava `'sistema'` por HTTP — RESOLVIDO (U-NOVO-TASK-ORIGIN-SISTEMA, QA F3, 09/11/2026)

Achado em `qa-f3-cmcrm-t1a` ao corrigir U-CRMB-22-RESSALVAS-MOTOR (c) (ver histórico acima,
mantido por rastreabilidade): `'sistema'` (só `runSlaSweep`, `infra/temporal/src/
activities.ts`, deveria gravar, mesmo raciocínio de `'automacao'`) continuava em
`HTTP_TASK_ORIGINS` e era aceito pelo DTO — qualquer usuário autenticado podia criar uma
tarefa com `origin: 'sistema'` por HTTP. Decidido pelo agent-master (09/11/2026, sessão
final da F3): mesmo tratamento de `'automacao'`. Medido antes de corrigir: nenhuma tela nem
cliente de API em `apps/web` envia `origin: "sistema"` por HTTP, então não havia consumidor
legítimo a quebrar. `HTTP_TASK_ORIGINS` (`apps/api/src/modules/tasks/dto/create-task.dto.ts`)
agora exclui `'automacao'` E `'sistema'`; `runSlaSweep` continua gravando `'sistema'` direto
via Kysely (nunca pelo DTO). Prova: `apps/api/test/unit/tasks-origin.spec.ts`.

## `coercePreencherCampoValue` (ação de automação) sem guard de objeto/array e sem tratar `null` em campo texto — RESOLVIDA (U-NOVO-COERCE-PREENCHER-CAMPO, QA F3 fix2, 09/11/2026, commit `2ae91f8f`)

Achado em `qa-f3-cmcrm-t1a` ao medir os chamadores de `coerceCustomFieldValue` para a ressalva
do agent-master sobre `7f6106e6` (ver `07-PROVA.md`). `coercePreencherCampoValue`
(`apps/api/src/modules/automations/automation-rules.service.ts:145-186`) é uma implementação
PRÓPRIA e SEPARADA do mesmo switch de `coerceCustomFieldValue` (`custom-field-write.ts`),
usada só na validação da REGRA de automação (`validatePreencherCampoPayload`, linha 310-330),
nunca no executor (`executePreencherCampo` grava direto as colunas já coagidas). O caso
`"text"` dela (linha 180) faz `String(rawValue)` sem o guard de objeto/array do item (3) de
`U-CRMB-22-RESSALVAS-GANCHOS` — um `actionPayload.value` malformado grava `"[object Object]"`
como texto real; e se alguém configurar a ação para LIMPAR o campo (`value: null`), grava a
STRING `"null"`, não limpa nada (comportamento silenciosamente errado, não 400). Resolvido eliminando `coercePreencherCampoValue`: `validatePreencherCampoPayload`
passa a chamar a MESMA `coerceCustomFieldValue`, com `null`/`undefined` interceptado ANTES
dela (mesma disciplina de `setValue`/`setManyCustomFieldsOnCreate`) — campo obrigatório sem
valor → 400; campo não obrigatório → payload de limpeza (colunas `value*` todas null), que o
executor (`executePreencherCampo`) grava tal como antes, sem mudar o formato que ele lê.
Prova em `07-PROVA.md` ("F3 fix2 ... U-NOVO-COERCE-PREENCHER-CAMPO").

## Obra 2 / 1B (16/11/2026) — sobras da lista de etapas

- `apps/web/src/pages/opportunities/TimelineRail.tsx` ficou SEM consumidor (a `FaseBar` era o único);
  arquivo removido em 28/11/2026 (ordem do dono de tirar código morto). Resta decidir, junto de `docs/reference/21stdev-sources/timeline-rail.md` se não
  houver outro uso previsto.
- Integração real com a frente 1A: confirmar no PreSales que `details` e os 13 nomes novos chegam
  e que as chaves batem com `details_keys` do `event-catalog` (`chipsDoEvento` ignora chave
  desconhecida em silêncio).
- Rodar o e2e `cdc16-*` num ambiente com Playwright: `cdc16-f3-painel` e `cdc16-f5-prazo` usam
  `getByText(..)` e podem colidir com os rótulos novos do stepper (os de `.first()` aguentam).
- "Enviada" acende sempre (catálogo), mesmo com a entrega `pendente`/`falhou`; o badge de entrega
  do cabeçalho do cartão é quem diz que a entrega não aconteceu.


## `data_scope` sem como mudar depois — CMIaM F1 (18/11/2026)

- `CreatePermissionProfileDto` e o `update` de perfil não têm `data_scope` (decisão do dono: sem campo novo em API ou tela). Todo perfil criado depois da `0122` fica `own` até alguém mudar por SQL; o CMIaM é quem passará a decidir isso.
- Perfil `own` perde o que o `pre-vendas` tem (equipe e `presales_user_id`) e vira "restrito": série de saúde e agente de números consolidados ficam indisponíveis para ele.
- Deploy: aplicar a `0122` ANTES da imagem. Não aplicada no dev nem em outro ambiente nesta entrega.

## Login único, front (M2-3, 19/11/2026)

- Contra o servidor real só depois do M3-1. O front assume que `POST /auth/cmiam/logout` identifica a sessão pelo `Authorization: Bearer` (o contrato diz "sem corpo"); se o servidor usar outro identificador, ajustar `signOut`.
- `signOut` chama `/auth/cmiam/logout` em toda saída; fora de `managed` o servidor responde 404 e o front ignora.
- Referrer-Policy da página de retorno é `<meta>` (o `vite.config.ts` é da onda B1); o cabeçalho global segue `strict-origin-when-cross-origin`.
- e2e de login local não rodou (ambiente fora do ar).


## CMIaM F3, frente B, onda 1 (19/11/2026) — o que ficou aberto

- **Medição de `request.ip` atrás de Caddy + nginx: FEITA na demo (F11-C53, 26/11/2026)**; resultado e lista em `04-INTEGRACOES.md` (IP do cliente). Cuidado permanente: se o contêiner `proxy` for recriado, o IP do nginx pode mudar e `TRUSTED_PROXIES` precisa ser atualizada; sem os DOIS IPs, `request.ip` fica no do Caddy. Reconferir antes de qualquer instalação nova com dois saltos.
- **13 rotas citadas, 12 listadas.** O contrato diz "13 rotas"; as nomeadas no doc 03 §4 são 12 (ver `05-DECISOES.md`). Confirmar com o `agent-cmiam` se há uma 13ª.
- **`TRUSTED_PROXIES` não vem preenchido por padrão** nem no compose de instalação (a sub-rede é dinâmica): até o operador configurar, o limite por IP continua compartilhado atrás do nginx. Fixar a sub-rede do compose ou resolver o proxy por nome é decisão de instalação.
- **O limite por IP é em memória, por processo** (os baldes `cmiam-machine` e `cmiam-auth`); o doc 02 pede limites no Postgres para o verificador de contingência (onda seguinte).
- **Retenção de `iam_machine_jti` e de `iam_applied_operation`**: resolvida no M2-2 por varredura oportunista dentro do processo da API (no máximo a cada 10 min por organização); não há job dedicado.
- **Log do nginx em erro** (`error_log`) ainda pode citar a query do retorno do login único se o upstream falhar; só o log de ACESSO foi tratado.
- **`Referrer-Policy: no-referrer` em `/auth/cmiam/retorno`** é do `web` (frente B seguinte); o nginx não define cabeçalhos.
- **Botões do front das rotas bloqueadas** continuam ativos em `managed` e mostram o 409 da API (tela é F5).
- **Pino SPKI com `node:https`** continua sem teste real (onda seguinte, canal fixado).

## CMIaM F3, M2-1 — núcleo de sessão (19/11/2026) — o que ficou aberto

- **Sem rota ainda.** `abrirSessaoCmiam` e `revogarPorCmiamSid` não têm chamador em produção até o M3-1 (`/auth/cmiam/{callback,backchannel-logout}`); só os testes os exercitam. `abrirSessaoCmiam` NÃO confere vínculo nem modo: quem chama (o `callback`) resolve a conta pelo vínculo.
- **Janela de emergência e sessão.** Quando a janela fecha, a sessão local que o mestre abriu dentro dela continua válida até expirar ou ser revogada. A regra do contrato é só sobre ENTRAR; revogar na saída da janela seria decisão nova.
- **Uma consulta a mais por login** (`iam_integration`, uma linha por candidato). Medida só em teste; sem número de latência.

## CMIaM F3, M2-2 (19/11/2026) — o que ficou aberto

- **Resolvidos no M2-4** (seção abaixo): `TENANT_MISMATCH` (migration `0127`), limites por IP, `kid` e tamanho, alerta de R15/R16.
- **`parked_item_count` de R08 é sempre 0** até existir o repasse de R06 (F4).
- **"Consegue entrar" na trava do último administrador** = vínculo ativo ou senha local presente; se o modo `managed` passar a bloquear o login local, a conta com senha deixa de contar e a regra muda. Confirmar com o `agent-cmiam`.
- **R18 `security_events_available`** passou a disparar a consulta de P05 no C-1 (antes só log) e `jwks_changed` chama um gancho no-op (`CMIAM_JWKS_INVALIDATION`) até o M3-1 ligá-lo.
- **A janela de 10 s de R18 é em memória do processo**: com mais de uma réplica da API cada uma atende o seu aviso. O aviso não carrega dado, então o efeito é uma busca de JWKS a mais.
- **Chave de release é a DEV.** `release-dev.pub` vale até a F9 decidir a de produção; trocá-la exige novo `.sig`, nova impressão em `ci.yml` e novo tarball.
- **Migrations:** a `0124` é do M2-1; a do `TENANT_MISMATCH` saiu como `0127` (M2-4), porque a `0125` e a `0126` são de outras sessões em paralelo.

## CMIaM F3, M2-4 (19/11/2026) — o que ficou aberto

- **Ordem de aplicação da `0127`.** A `0125` e a `0126` são das sessões M3-1 e M3-2. O Kysely recusa migration anterior ainda não aplicada: quem integrar na `main` precisa mesclar as três antes de migrar um banco que já tenha só a `0127`.
- **Tetos de 300/min por IP e por (`kid`, rota) são escolha minha:** o doc 03 manda ter o limite, não o número. R06/R07/R09 terão limite próprio na F4. `CMIAM_MACHINE_KID_RATE_LIMIT_PER_MINUTE` ajusta.
- **Limites em memória, por processo** (como o `GlobalRateLimitGuard`): com mais de uma réplica da API o teto efetivo é `réplicas × limite`. O IP é contado duas vezes em paralelo (guard global e `CmiamMachineLimits`), com o mesmo teto; em produção o guard responde primeiro.
- **O corpo grande é lido pelo parser antes do teto do SDK.** O Fastify rejeita acima de 1 MiB (413 no envelope); abaixo disso o SDK aplica `CMIAM_MACHINE_MAX_BODY_BYTES`. Subir esse valor acima de 1 MiB não adianta sem mexer no `bodyLimit` do app.
- **`kind = cmiam_acesso_administrativo` não está na união `NotificationKind` do `web`** (`apps/web/src/api/notifications.ts`, fora do escopo desta tarefa). Em execução o sino só navega pela `route` e funciona; falta o tipo e, se se quiser, ícone próprio.
- **Alerta só de R15 de conta administradora e de R16** (decisão do master). Recusas de proteção (`LAST_ADMIN_PROTECTED`, `ACTOR_NOT_PRODUCT_ADMIN`) seguem só em `audit_log`, como no M2-2.
- **`kid` repetido entre organizações** (a PK de `iam_machine_key` permite) dá `TOKEN_INVALID` quando a organização afirmada não o tem; o comando `cmiam-integration` não impede o cadastro repetido. O CMIaM deve emitir `kid` único por instalação.

## CMIaM F3, M3-2 (19/11/2026) — o que ficou aberto

- ~~`CmiamOidcRuntime` monta o `OidcClient` sem `jwksStore`~~ **Resolvido no M3-1**: `EnvCmiamOidcRuntime` agora delega ao `CmiamOidcService` (módulo `cmiam-login`): UM `OidcClient` por processo, com o JWKS em `iam_jwks_cache`, atualizado por R18; login, logout e back-channel o compartilham. A variável do `kid` é `CMIAM_CLIENT_KEY_ID`.
- ~~`callback` não confere `iam_ended_sid`~~ **Resolvido no M3-1**: V15 (lista consultada antes da prova) e a corrida do doc 01 §8, passo 7 (reconferência ao fim do `callback`, revoga por `cmiam_sid` e responde `session_revoked`).
- **`jti` do token de saída só em memória do processo**: com mais de uma réplica, uma repetição pode cair noutra; o efeito é nenhum (revogação e `iam_ended_sid` idempotentes).
- **Alerta de aviso expirado é só log** (`auth.cmiam.logout_pending`): sem canal de alerta (decisão de produto, igual ao M2-2).
- **Limpeza de `iam_logout_outbox`**: linhas `done`/`expired` ficam; sem varredura nesta entrega (a de `iam_ended_sid` é oportunista, no próprio back-channel).


## CMIaM F3, M3-1 (19/11/2026) — o que ficou aberto

- **Sem e2e contra o CMIaM real.** Só o canal fixado foi provado (TLS + pino na borda de dev). Quando o app do CMIaM estiver no ar atrás da borda: parear (`cmiam-admin client register`), `mode preparing` → `managed`, e rodar o fluxo no navegador em `https://cmcrm.dev.cloudmountain.lan:9445`.
- ~~Auditoria `auth.cmiam.*` só em log estruturado~~ — resolvido no C-1: entra em `audit_log` (com limite por janela nos eventos sem autenticação).
- ~~Contingência (bloco C): `iam_link_state` e sondador não existem~~ — resolvido no C-1 (provider real de `CMIAM_LINK_STATE`; ver a seção do C-1 abaixo).
- **Primeira cópia do JWKS**: o pareamento ainda não grava `iam_jwks_cache`; a primeira cópia vem do primeiro `kid` desconhecido (ou de R18). Sem o CMIaM no ar nesse instante, o primeiro login falha com `invalid_proof`.
- **Mestre pela janela**: o access token já emitido vive até vencer (5–60 min) depois do fim da janela; a sessão (refresh) é que acaba.

## CMIaM F3, C-2a (19/11/2026) — o que ficou aberto

- ~~O estado real é da C-1~~ — resolvido no C-1: o provider de `CMIAM_CONTINGENCY_GATE` é `ContingenciaPelaLigacao` (lê `iam_link_state` e `iam_refusal_ledger`); `registerLogin` grava a evidência, e o `iam_contingency_event` segue sendo da F4.
- **Códigos de contingência e liberação temporária (F4).** R17 valida e ignora `contingency_codes`; conta com `mfa_required` é recusada no login. Sem `grant_code`, `iam_contingency_code` nem `iam_temporary_access`.
- **Reconciliação P06 e `code_id`/`identity_epoch` por item** não fazem parte desta entrega; `iam_account_link.last_known_epoch` é lido (`identity_epoch >= last_known_epoch`) mas quem o grava é o feed P05.
- **Frase da recusa** é a do login local (decisão em 05-DECISOES); o documento 02 §4 pede outra.
- **Medição pendente do scrypt real em carga**: o atraso do caminho negativo (300 ms) é um padrão, não uma calibração medida neste hardware.
- **`UV_THREADPOOL_SIZE >= 8` agora derruba o boot** se faltar: quem sobe a API fora do compose, do `pnpm dev` e do `pnpm start` precisa exportar a variável.

## CMIaM F3, C-1 — contingência, parte 1 (19/11/2026) — o que ficou aberto

- **O login por verificador abre de verdade a partir do C-1**, nos três estados do doc 02 §3.3, pelo gate `ContingenciaPelaLigacao`. Recusa durável vigente = linha do livro sem `cleared_at` e com época não superada por `last_known_epoch`; nada além do feed e do `refusal_cleared` a remove.
- **`material_revoked` só é auditado.** A remoção do verificador (`iam_contingency_credential`) é de quem criar a tabela (C-2a); o evento já chega, grava `contingency.material_revoked` e, com `revoke_sessions`, derruba as sessões.
- ~~Reconciliação sem itens~~ — resolvido na C-3: `CMIAM_RECONCILIATION_SOURCE` é `CmiamReconciliationService` e `iam_contingency_event` existe (migration 0130); ver a seção C-3 abaixo.
- **`kid` e `nonce_hash` de `iam_availability_evidence` ficam nulos**: `probeAvailability` do SDK 0.1.0 não os devolve.
- **Sem alerta de webhook** (`CMIAM_ALERT_WEBHOOK_URL`) nem faixa de interface: só sino e log. A declaração informa a idade do último feed no alerta, não de forma contínua.
- **Alerta de declaração e de volta a `NORMAL` usa o mesmo `kind`** (`cmiam_acesso_administrativo`) e a rota `/admin/users`; a tela do sino não os distingue pelo ícone.
- **Sondador desligado sem `CMIAM_PROBE_BASE_URL`** (o log avisa uma vez): sem ele a contingência nunca abre sozinha, só por declaração a partir de `ANOMALY`, que também depende dele para fazer a sonda.
- **Sem prova contra o CMIaM real**: a sonda foi provada contra um servidor TLS de teste que fala o contrato do doc 02 §3.1 (assinatura Ed25519, nonce, `X-Cmiam-Listener`). O listener real da sonda do CMIaM é da F2.

## CMIaM F3, C-3 — reconciliação P06 (19/11/2026) — o que ficou aberto

- **Só `login_success`.** `code_consumed` (com `code_id`), `grant_issued`, `grant_used`, `local_deactivation`, `login_failure_summary` e `state_transition` são F4: o CHECK de `kind` já os aceita, nada os grava ainda. O produto marca `code_consumed` e `deactivation_applied` se o CMIaM os devolver, sem efeito próprio.
- **Sem prova contra o CMIaM real** (a resposta de P06 e a regra de `revoke_session` por época são as do servidor de teste, escritas do doc 02 §12). A F2 do CMIaM fixou o contrato; a prova conjunta é da integração.
- **`audit_log` do login de contingência** ainda usa `cmiam.contingency.login`; o nome do doc 02 §13 (`contingency.login_succeeded`) não foi adotado nesta entrega.
- **A volta da sonda executa a reconciliação** (dentro da trava `cmiam-link:<org>`): um lote lento do CMIaM atrasa a próxima sonda do mesmo processo. O timeout do SDK é de 10 s por chamada.
- **Eventos nunca são apagados** (sem retenção): a tabela só cresce com o número de logins de contingência. Política de retenção é decisão do dono.
- **Teste frágil já existente**: `cmiam-contingency.spec.ts` "declara a partir de ANOMALY" sem `ORDER BY` (ver `07-PROVA.md`).
- **R02/R03/R07 sem prova contra o CMIaM real** (F4-C1): testados com tokens assinados no teste. A reimplantação no dev é da onda S2. A trava de último administrador e o teto de R06 entraram no F4-C2.
- **R06/R09 sem prova contra o CMIaM real** (F4-C2): testados com tokens assinados no teste. O teto de 30/h e o `Retry-After` valem para R06; R07/R08/R09 seguem só nos tetos de 300/min por IP e por `kid`.
- **R06 não invalida "códigos locais"** (doc 03, passo 2): os códigos de contingência `CRM-...` ainda não são gravados (C6); quando forem, o desligamento precisa invalidá-los junto com o verificador. Liberações temporárias (grants) idem.
- **Deadlock herdado — RESOLVIDO no F4-C3**: `setUserRole` e `setMasterEmail` passaram a tomar a trava do tenant antes da linha (ordem única, ver `05-DECISOES.md`).
- **R04/R05 sem prova contra o CMIaM real** (F4-C3): testados com tokens assinados no teste; a reimplantação no dev é da onda S2. A forma da entrada de catálogo (`entry_version`) foi fixada por mim a partir do exemplo do doc 03; o R10 (C4) precisa emitir o campo pela MESMA função e o CMIaM tratá-lo como opaco, ou as versões lidas em R10 não vão bater com as conferidas em R04/R05.
- **`LAST_ADMIN_PROTECTED` em R05 é defesa em profundidade**: com o autor exigido (outro administrador ativo com vínculo) a trava não dispara por esse caminho; só a prova forçada a exercita.

## CMIaM F4, C4 — R10 a R13 (19/11/2026) — o que ficou aberto
- **`approval_ref_count` do perfil é sempre 0**: as faixas de alçada (`approval_tiers`) referenciam capacidade, não perfil. Se um dia referenciarem, R10 e R13 passam a contar.
- **A FK `sales_targets.team_id` continua `ON DELETE CASCADE`**: a proteção está no código (recusa + trava da linha da equipe), não no banco. Trocar para `RESTRICT` exige migration e prova de que a exclusão da organização continua funcionando.
- **R11/R12 de perfil não aplicam `GRANT_EXCEEDS_ACTOR`** (D-11 é do CMPCP; o CMCRM usa só `ACTOR_NOT_PRODUCT_ADMIN`).
- **`catalog_hash` é opaco**: definido pelo CMCRM (capacidades + `kind|catalog_id|entry_version`). O CMIaM só compara igualdade.
- **R19/R06 e liberações temporárias**: fechado na F4-C6 (migration 0135): `invalidarAcessoDeContingencia` roda em R06, R19 e `eraseUserAccount`. Hoje R19 apaga vínculo e verificador.
- **`catalog_changed` em P07**: o tipo está no CHECK de `iam_event_outbox` e o drenador o entregaria, mas nenhum ponto do CMCRM o grava ainda (R10 segue como fonte de verdade).
- **Liberação sem tela (F4-C6)**: `grants` e `approve` só existem pela API; o administrador entrega o `grant_code` à pessoa fora do sistema. Tela e aviso ao sino do segundo administrador ficam para quando houver decisão de interface.
- **Validade do `grant_code` (F4-C6)**: o doc 02 §9 não fixa o prazo; o CMCRM usa 15 min (`CMIAM_CONTINGENCY_GRANT_MINUTES`, 5 a 60). Se o CMIaM ou o CMPCP fixarem outro valor, alinhar os dois produtos.
- **`local_deactivation` e `state_transition` em P06 (F4-C6)**: continuam sem emissor no CMCRM (só `login_success`, `contingency_code_used`, `grant_issued` e `grant_used`).
- **Worker do dev sem `RETENTION_DATABASE_URL` (20/11/2026)**: a purga da trilha de auditoria depois de `removeUser`/R19 (`purgeSubjectAuditActivity`) falha no `cmcrm-dedicated-worker`; a eliminação e o P07 valem, a trilha da conta fica sem purgar. O gancho `local-erase` avisa e devolve `{"ok":true,"audit_purge":"failed"}`. Conserto é configuração do compose do worker (credencial da role `cmcrm_retention`), fora do mandato do lead; devolvido ao `agent-master`.

## Demos no Proxmox — F2, preparação (24/11/2026)

Build das três imagens no sha `3c8330f6` (label de revisão conferido nas três) e pacote de
instalação da VM nova prontos em `cmcrm-dev-01:/home/sakae/demo2-pacote/`; roteiro versionado em
`production/infra/dedicated/INSTALACAO-DEMO-VM-NOVA.md`. **Aberto:** a chave pública do CMSaaS demo
novo ainda não existe; ela é literal do fonte do worker, trocada no build (`CMSAAS_LICENSE_PUBLIC_KEY`),
então exige rebuild só do `cmcrm-worker` quando a seed do CMSaaS a gerar (dono: operação do CMSaaS
demo). Imagem atual usa a chave de produção (`license_verified=f` até o rebuild).

Atualização: a chave pendente acima foi resolvida pelo commit seguinte (worker refeito com a chave do CMSaaS demo novo, ver INSTALACAO-DEMO-VM-NOVA.md).

## Limpeza de código morto, risco baixo (28/11/2026)

Origem: revisão independente do master 803158e (`cmcrm-803158e.md`) e ordem do dono de 28/11/2026 de tirar
"código sujo, lixo deixado durante o desenvolvimento". Cada item só saiu depois de `git grep -w` no repositório
inteiro (apps, packages, e2e, scripts, docs) sem nenhum uso fora da própria definição.

**Saiu:** `shell/Sidebar.tsx` e `pages/opportunities/TimelineRail.tsx` (arquivos); `DuplicatesIcon`;
`EnrichmentCardFallback`; `formatDaysAgo` e `formatConfidence` (`today/format.ts`); na api `isDealType`,
`opportunityRiskReasons`, `profileCatalogEntry`, `documentoPendente`, `contarCodigosLivres` e a classe
`NoopCmiamJwksInvalidation` (nenhum provider, módulo ou teste a usava: o provider real de
`CMIAM_JWKS_INVALIDATION` é o `CmiamOidcService`, `useExisting` em `cmiam-login.module.ts`; o token e a
interface ficam); 20 funções de clientes web sem chamador em `api/` (ai-analysis, approvals, automations,
communications, companies, enrichment, meetings, organizations, people, products, sales-targets, tasks, today).
Comentários e o texto da tela "Verificação do sistema" (Boas-vindas) deixaram de citar o Keycloak.

**Ficou, de propósito (registro):** `heavy-route.decorator.ts`, `integrations/microsoft/subscriptions.ts:29-78`,
a duplicação dos `pages/*/ui.tsx` e do `FileDropzone`, `getStorageRoot`, `formatCnpj`/`checkDigit`,
`e2e/tests/triagem-inbound.spec.ts` (médio/alto, fora do escopo); `isCustomFieldDimension`
(`api/report-definitions.ts`, sem chamador, mas fora da lista do contrato); os tipos `AiAnalysisRunDto` e
`MyDayTasksDto`, que perderam o único consumidor; restos de "Keycloak" em outros comentários (`InviteUserDialog`,
`PasswordPolicyPanel`, `LoginPage`, `users-teams.service`, `packages/db`, `e2e`, `contracts/generated`).

## O CMSaaS não assina `ia_kb_billing` nem as notas da versão — 31/12/2026

`latest_release` sem conferência foi corrigido no LOTE9. Restam dois dados que o CMSaaS envia sem assinatura: `ia_kb_billing` (o CMCRM o aceita só junto de uma licença conferida) e `release_notes_md` de `GET /heartbeat/releases/:id` (buscado só para versão conferida). Conferir o conteúdo deles depende de o CMSaaS passar a assiná-los.

Uma oferta de versão gravada sem conferência antes do LOTE9 fica na tela até a próxima resposta conferida.

- **Nome do campo do `kid` em comandos e mensagens (fechado em 31/12/2026, PAR4)**: o CMSaaS devolve `signing_kid` (comandos) e `messages_signing_kid` (mensagens, só com keyset aplicado) e assina o envelope como `{commands, latest_release, kid}` e `{messages, kid}`. O CMCRM lia `kid`, que não existe na resposta: toda assinatura de comando era recusada. O CMSaaS marca o comando como entregue no envio, então os recusados até o conserto não voltam sozinhos.
- **Antes do primeiro keyset**, payload com ou sem `kid` verifica pela chave atual do build (um CMSaaS que já mande `kid` não pode derrubar a licença). Depois do primeiro keyset, payload sem `kid` é recusado: o CMSaaS precisa assinar com `kid` antes de entregar o keyset v1.
- **Ordem de migration**: a `0143` foi criada depois da `0144` na mesma branch. Banco que já aplicou a `0144` não sobe a `0143` pelo migrator (ordem alfabética); em desenvolvimento, desfazer a `0144` e subir as duas. Nenhum banco publicado tem a `0144`.
- **Forma do 403 de suspensão (decisão do CMSaaS)**: o CMCRM só apaga a configuração offline num 403 cujo corpo traga `license.status = "suspended"` com `signature` válida. Se o CMSaaS devolver o 403 sem licença assinada, a suspensão só cortaria o modo offline pelo envelope `revoked` ou pelo vencimento de 72 h. Confirmar a forma real do 403.
- **Reserva do teto**: a estimativa usa 1 token a cada 3 caracteres na entrada e o limite de saída (8192 na Anthropic, 16384 nos demais); é conservadora e pode recusar uma chamada pequena quando o saldo restante é menor que a estimativa. Reserva presa por queda do processo some quando o próximo envelope é aplicado.
- **Interruptor por instalação (SEGINFO R3/L5)** é do lado do CMSaaS: o admin confere a impressão mostrada em Subscrição e Licença e liga o IAcache lá.

- **Piloto cloudflare (15/12/2026), 3 decisões do dono: FECHADAS no CRM-Q3 (15/12/2026).** (a) demanda amarrada ao par (migration `0159`; demandas antigas seguem como legado); (b) limite de análises automáticas de IA por usuário, configurável em Administração > Consumo de IA, padrão 20 por 24 horas (migration `0160`); (c) criação direta em etapa ganha/perdida recusada com 400. Detalhe em `05-DECISOES.md`. Resta como limite aceito: o teto de (b) não reserva vaga sob pedidos simultâneos do mesmo usuário, e (a) só muda o comportamento quando houver um segundo par.

## Parecer jurídico de 22/12/2026: o que fica em aberto

Substitui o item do interruptor por instalação do IAcache (D17): a função foi desligada no produto.

- **CMSaaS:** parar de emitir `offline_config` e `offline_config_signature` no heartbeat e de guardar ou enviar a chave do provedor para a instalação; não exigir `iacache_public_key` nem `applied_offline_config_version`; manter `POST /api/ai-proxy/usage-batch` até os usos antigos escoarem; honrar `Idempotency-Key` (409), sem o que o repetir do laço do agente pode ser cobrado duas vezes.
- **Chave de provedor já guardada (decisão do dono: manter ou apagar):** `platform_iacache.config_encrypted` e o par X25519 (`private_key_encrypted`, `public_key_spki`), cifrados, sem leitor no código. Só existem em instalação que ligou o IAcache.
- **`.env.example` de `apps/api` e `infra/temporal`:** não conferidos (leitura barrada por regra de permissão); se ainda listarem `OPENAI_API_KEY`, a linha é morta.
- **Instalação sem internet:** o pnpm está dentro das imagens da API e do worker; falta rodar `infra/dedicated/test-offline-migrations.sh` em imagem construída deste código.
- **Correio:** refazer conforme `tecnico/correio-integrado-desenho.md`, depois da validação jurídica.

## 23/12/2026: credencial em registro, o que falta fora do código

- **Caddy do cmcrm-dev-01** (precisa de root): `/var/log/caddy/acesso.log` tem 432 linhas com `x-pair-key` em claro (27/10 a 06/12/2026, 4 chaves distintas), legível por qualquer usuário do host. Aplicar o filtro de `docs/tecnico/operacao.md`. Apagar o arquivo antigo e trocar as chaves é decisão do dono.
- O código de `mascara-credenciais-2212` está na `integracao-2212`, sem merge na `master` nem publicação.
- Pedido montado com `..` depois do token do Read.ai (`read-ai/<token>/../../x`) sai do `location` protegido e, com o upstream fora, vai ao `error.log` do nginx. Só quem já tem o token monta esse pedido.

## Emergência antes da virada (23/12/2026)
- Prova contra um CMIaM real da emergência antes da virada e do `identity` por `system_event` (SDK 0.8.0 e branch do CMIaM ainda fora da main).
- Contrato x CMPEX: o CMPEX aceita R06/R19 em `preparing`; o contrato §4.1 e o vetor do SDK mandam recusar, e o CMCRM segue o contrato (o feed P05 cobre suspensão e desligamento). Eliminação (R19) pedida em `preparing` precisa ser repetida depois da virada.
- Janela estreita entre o relatório da virada e o commit: recusa do feed que chegue nela tira o material sem barrar a virada (falha fechado: a pessoa não entra).

## Squawk da 0165: exceção aceita (decisão do dono de 23/12/2026)
- A linha 276 da `0165_audit_log_mask_never_delete` remove a chave estrangeira `audit_log.actor_user_id -> users` (`drop constraint`); o squawk acusa `ban-drop-constraint`.
- Ela é necessária porque a chave era `on delete set null`: apagar um usuário ou uma organização zerava o "quem" da trilha.
- Sem ela, a máscara de titular também pode gravar um pseudônimo que não existe em `users`.
- Na trilha, a linha não apaga nem altera registro; o banco só deixa de exigir que o autor ainda exista em `users`.
- O dono aceitou a exceção em 23/12/2026. Ela é um `squawk-ignore ban-drop-constraint` só nessa instrução; a regra continua ligada para as demais.

## API não sobe fora de `NODE_ENV=production` (achado em 23/12/2026, já vinha da master)

`main.ts` monta o Swagger quando `NODE_ENV` não é `production`, e o adaptador Fastify pede `@fastify/static`, que não é dependência do projeto: a API encerra na partida. DEV e demo rodam em `production` e não são afetados. Conserto: acrescentar a dependência (ou retirar o Swagger).

## Rotas sem botão por decisão, propostas para retirada (24/12/2026)

- `POST /ai-analysis/run`: substituída por `POST /ai-analysis/threads/ask`.
- `POST /ai/autonomy/automatic-executions`: caminho de ensaio do contrato de ação automática; o gatilho real é a rota interna do worker.
- `POST /privacy/anonymize`: a tela faz o mesmo em dois passos registrados (pedido e execução).
- Moeda e idioma em `PATCH /organizations/me/operational-settings`: nada no produto lê essas colunas, por isso a tela não as oferece.

## Telas igualadas: o que ficou (24/12/2026, telas-crm-2412)

- O nome antigo "Pre-Sales" continua em propostas, funil da pré-venda, trilha, avisos e mensagens de erro (cerca de 100 frases; parte é gravada no banco e lida por `proposals/format.ts`). Trocado só em Integrações e nas telas de bloqueio.
- O selo de risco no cartão e na ficha da oportunidade ainda usa a regra antiga de dois sinais (`pages/opportunities/format.ts`), diferente da contagem.
- Quando quase toda oportunidade tem algum alerta, "Em risco" separa pouco. Subir o corte para "críticas ou altas" é decisão do dono.
- `telas.sh` não foi executado; roda na junção, com as imagens dela. Não cobre aprovação de liberação temporária, retomada ao CMPEX nem aviso de canal interno.

## Achados em defeitos-admin-2412 (24/12/2026)

- Read.ai: "Janela de comparação" e "Fonte de análise preferida" são gravadas e nenhum código as lê.
- Esquecimento acima de 5.000 citações é recusado e não há hoje outro caminho para executá-lo (o comando de reaplicação pós-restore só repete o livro). Precisa de decisão: comando de suporte fora da tela.
- Publicar o esquecimento: migração 0184, API e worker juntos.
- CMPEX: não conferido se o receptor aceita a revisão que falta depois de uma desistência.
- Junção com `crm-completo-2412`: manter `InputDeNumero` e `InputNumero` de lá.


## Motivo da perda é texto livre onde o servidor exige a lista (24/12/2026)

Com motivos cadastrados (`taxonomy_terms`, `loss_reason`), `moveStage` só aceita um deles, mas o Kanban e a ficha pedem texto livre: a pessoa só descobre a lista pela recusa. Falta rota que liste os motivos e o campo virar lista nas duas telas.

## Defeitos vistos ao escrever o manual por processos (24/12/2026, `manual-processos-2412`)

1. Lead recém-criado aparece sem pontuação na lista até recarregar.
2. Fila de Aprovações e avisos não mostram cliente nem negócio.
3. Instalação sem CMPCP mostra as abas PreSales e Mensagens na ficha do negócio.
4. "Definir ação" (Meu Dia) abre a ficha, que não tem onde escrever a próxima ação: só a janela de mudança de etapa grava.
5. Não há como trocar, pela tela, o responsável de um negócio que já tem dono ativo.

## L6 (30/12/2026)

- A busca de documentos da IA por empresa (`agent-runtime.ts`, `search_company_documents`) filtra por empresa, sem o recorte de carteira de `documents`. É anterior ao L6, foi só lida, e agora alcança texto de mais formatos.
- Arquivo do titular (dados de uma pessoa) com o texto dos documentos: depende do L13.

## L7 (30/12/2026)

- O item do L6 sobre `search_company_documents` sem recorte de carteira está corrigido.
- Corrigido no L9: as consultas da IA por empresa (reuniões, tarefas, propostas, oportunidades, conversas, atividades e ranking de contas) aplicam o recorte de quem pediu; sem pessoa identificada não devolvem registro (exceção: a própria conversa que disparou o gatilho automático).
- Aberto: os agregados organizacionais (`list_open_opportunities_summary` e `query_*`) seguem sem recorte, protegidos pela permissão de relatórios. A análise de conta gravada por quem vê a conta inteira é lida por quem abre a empresa.
- Gravação de reunião: a anotação anterior estava errada. O fluxo só transcreve com veredito `clean` desde a fase 6; agora há teste (`gravacao-so-apos-antivirus`). Não há rota de download dela.
- O esquecimento reescreve o texto e descarta o índice; conferir se sobra vetor antigo em `embeddings` (a busca vetorial e a exportação não o leem).
- `aud15-erasure-lugares`: `team_letters.envelope` e `bid_leads.separation_reason` sem tratamento (vêm das partes novas do L1; não reconferido na base neste lote).

## Mensagens da equipe (L11, 30/12/2026)

1. ~~Em 390 px o campo de envio fica abaixo da dobra.~~ Resolvido em 30/12/2026 (R10).
2. `e2e/tests/phase3-admin-integrations-and-tiers.spec.ts` ainda espera o menu sem **Mensagens** (resolvido em 30/12/2026, R10: caso reescrito).
3. As imagens e os roteiros do manual que mostram o menu sem pré-vendas precisam ser refeitos.
4. A aba do CMPCP não foi vista com um par real.

## Mensagens com o CMPCP (R10, 30/12/2026)

- O lado do CMPCP não está construído: provado só contra substituto. Falta o par real.
- A ocultação do titular não alcança a cópia já entregue ao CMPCP.
- `e2e/tests/phase3-admin-integrations-and-tiers.spec.ts` cria várias organizações e a API aceita uma por instalação: cada teste só roda sobre banco vazio, e o de SLA entre duas organizações não roda.
- As imagens do manual não mostram a aba Mensagens nova.

## Reunião, R4-3-005 (30/12/2026)

- Sugestão medida só com IA substituta: a qualidade da separação entre ação nossa, promessa e cumprida com o modelo real não foi vista.
- ~~O arquivo não se baixa pela tela.~~ Resolvido em 30/12/2026: **Baixar** na reunião, pela rota `/documents/:id/content`.
- Apagada a reunião pela retenção, o arquivo fica e passa a seguir o acesso e o prazo de documentos.
## L9 (30/12/2026)

- A data prevista de fechamento não é preenchida a partir do edital (parte do R3-9C-A05): a conversão segue sem data automática.
- Prova de não duplicar com editais reais das seis fontes estaduais: depende do L8E.
- L10 (30/12): a caixa de fornecedores passa pelo certame. Abertos: homologação com servidor de e-mail e portais reais (DMARC); arquivo do titular e retenção dos eventos de fornecedor (L13); evento de suspensão não suspende lembrete.
- Suíte inteira não rodada; fica para a rodada única do conjunto.
## Radar estadual (30/12/2026)

- Sem tela: liga/desliga, origem, itens e edital só pela API e no texto do lead (L9).
- ~~PE sem itens~~ (resolvido no P0F, ver 04): o TCE-PE tem itens em `Remessa_ProcessoContratacaoOrcamento`, mas o `codigoLegadoLICON` não casou com o `CODIGOPL` em 16 licitações recentes testadas.
- PB: o endpoint de itens só trouxe itens de ata; os 9 editais abertos na leitura de 30/12 não tinham nenhum.
- RJ, ES e BA só têm edital quando a publicação do PNCP foi coletada; a coleta do PNCP começa na véspera de ligar o perfil.
- RS: leitura dos dois anos com itens não foi medida ao vivo (cerca de 350 MB a 260 KB/s no pior caso; limite de 50 minutos).
- A mesma compra em dois sistemas com o processo escrito de formas que não se reduzem aos mesmos algarismos não é detectada.
## Aviso de esquecimento (R10 §13, 30/12/2026)

- Provado com as funções e rotas reais do CMPCP (`mensagens-3012`, 15232235) nos dois sentidos, em pilha descartável. A validação da chave (CMSaaS) e o login de pessoas do CMPCP foram substituídos; falta o par real.
- O cliente do worker para o CMPCP (`presales/port-client.ts`) não tem tempo limite próprio: um CMPCP que aceita a conexão e não responde segura a chamada até o limite da atividade, e o motivo não é gravado naquela tentativa. Vale para todas as chamadas, não só para o aviso.
- O manual de administração ainda não tem a imagem do pedido vindo do pré-vendas.

## P0F (30/12/2026)

- Lead digitado ou vindo de e-mail de portal só é comparado pela identidade (órgão, processo, número): não traz objeto, valor nem datas para a comparação por semelhança.
- Evento de suspensão do e-mail de portal cala os lembretes só depois de aprovado por uma pessoa.
- Falta a suíte inteira, o e2e e a prova com o par CMPCP real.

## REV-B (30/12/2026): o que ficou como está

- **B7:** o arquivo é apagado depois de gravar o banco. A ordem inversa trocaria uma linha sem arquivo, que se resolve sozinha, por um arquivo órfão permanente.
- **B8:** a cifra não amarra o id da linha. Mudar exige trocar a cifra em cerca de 16 pontos, inclusive exportação e esquecimento; explorar exige escrita no banco.
- **B9:** migrações que se recusam a voltar com dado (a 0212 é irreversível por ordem do dono).
- **CMPCP:** falta mandar `changed_at` e `proposal_chain_id` (`CONTRATO-ORDEM.md`, no dossiê da conferência).
- Fontes estaduais não leem `robots.txt`.

## Cifra das mensagens sem o id da linha (B8, 30/12/2026)

O dado autenticado é organização, coluna e versão da chave. Quem já escreve direto no banco pode copiar o texto cifrado de uma linha para outra da mesma organização e coluna, e o aplicativo o mostra a quem lê a linha de destino. Corrigir pede mudar os pontos que cifram e decifram e recifrar o que existe.

## 31/12/2026 — FECHAREV6

- Expurgo à mão ou agendado: o `retention_purge` é gravado pelo worker em transação seguinte à que apaga; se o processo cair entre as duas, ficam só as linhas dos gatilhos das tabelas auditadas.

## 31/12/2026 — PAR1 (trivy)

- As imagens de api e worker levam `tar` 8.0.2 (dois alertas altos) dentro do `pnpm` 12.25.1 do cache do corepack. Não vem do lockfile; fecha ao subir a versão do `pnpm` (`packageManager`, Dockerfiles e CI).
- As imagens do DEV (`dae7b3f5`/`65c3f262`) seguem com `sharp` 0.34.5 até a próxima publicação.
- Sem correção no fornecedor nesta data: pacotes do sistema com alerta nas imagens (1 crítico na api, 5 no worker).

## 31/12/2026 — LOTE11

- O CMSaaS não assina `ia_kb_billing`: até assinar, o orçamento não se ajusta pelo faturado e o cartão fica no último valor.
- `commands`, `latest_release`, `messages` e notas são assinados sem instalação nem data. O CMCRM só os aceita junto de licença aceita, mas quem intercepta a rede ainda pode juntar um envelope antigo a uma licença nova. Depende do CMSaaS.
- Com bloqueio em vigor não há tela para trocar a chave da API: se o CMSaaS revogar a chave durante o bloqueio, a licença que o solta não chega.
- Falta de chave da API grava a falha mas não conta para o aviso das três seguidas (já era assim).
- `billed_cost_usd` de cada resposta do `ai-proxy` soma no orçamento sem assinatura.

## LOTE17 (01/01/2027)

- Expurgo de retenção e lista de verticais presos não aparecem em tela; só saem pelo sinal de vida.
- Com o envio do cancelamento falho, "Cancelar demanda" continua ao lado de "Enviar cancelamento de novo".
- Expurgos perdidos antes da 0302 não têm como ser reconstruídos.

## LOTE22 (01/01/2027)

- Provado com Postgres descartável e dois processos worker. O DEV publicado tem um worker: o comportamento com dois não foi visto lá.
- Depois de reiniciar o worker, um aviso de verticais ou de limpeza que o processo anterior deixou pode durar até 32 min.
- `presales_envio_falhas` (LOTE20) não estava declarada na exportação da organização; declarada como excluída neste lote.

## LOTE21 (01/01/2027)

- Provado só em teste: os cinco pontos, com dois workers simulados no mesmo processo. O DEV publicado tem um worker.
- Depois de uma falha ao gravar um item, o aviso de envios pode durar até 3 minutos (a posse) além da volta ao normal.

## LOTE20 (01/01/2027)

- Resolvido: `codigos.test.ts` voltou a passar.
- No DEV desde 01/01/2027 (`ef9f41cb`, banco `0305`). Provado lá: arquivo sem permissão entregue depois de devolvida; aviso da organização na tela e sumindo. Fotos em `cmcrm-conferencia/evidencias/lote20/`.
- Enquanto um arquivo ilegível é relido (até 36 min), os envios seguintes da mesma demanda esperam.
- Não provado no DEV publicado: pasta de guarda inacessível e falha de verticais e retenção (só em teste).

## LOTE19 (01/01/2027)

- `apps/web/src/shared/codigos.test.ts` reprova desde `322e383e`: a assinatura `kind: "mensagem"` em `apps/api/src/modules/presales/envios.ts:95` é lida como código sem rótulo. Conserto: trocar a anotação do parâmetro (não é rótulo de tela). Fora do contrato do LOTE19.
- Não provado no DEV publicado: arquivo sumido, retenção com linha de mais de 90 dias e retrato trocado (provados só em teste).

