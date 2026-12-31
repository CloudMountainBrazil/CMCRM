import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
// apps/api/test/unit -> production/
const repoRoot = path.resolve(here, "../../../..");

/**
 * Regressão de CMCRM-P3-005 (Fase 3, segurança — Alto, mitigado com controle
 * compensatório): `withScheduler()` (`packages/db/src/tenant-context.ts`) ativa 5 policies
 * de RLS PERMISSIVAS cross-tenant (`*_select_scheduler`, `current_setting('app.is_scheduler',
 * true) = 'true'`) sem nenhum recorte de coluna — hoje os 9 call sites reais só selecionam
 * `id`/`organization_id`/chave de lookup (confirmado por revisão manual linha a linha), mas
 * nada no BANCO impede um `select *` mais largo amanhã, o que vazaria credenciais cifradas
 * de integração de TODOS os tenants (5 dos 9 call sites ficam em rota HTTP, 3 delas sem
 * `JwtAuthGuard`). Reescrever as 5 policies como views `security_barrier` de coluna
 * restrita é o fix estrutural completo (recomendado para a Fase 4/5, registrado na matriz
 * de achados) — fora do escopo seguro de aplicar sem uma rodada dedicada de migração+testes
 * de banco nesta fase. Este teste é o controle compensatório imediato: qualquer novo uso de
 * `withScheduler()` fora dos 9 call sites já revisados quebra o CI e força revisão manual
 * consciente antes de expandir a superfície cross-tenant, em vez de um vazamento silencioso
 * de 1 linha passar despercebido (o próprio docstring de `tenant-context.ts` já estava
 * desatualizado há várias fases — "uso conhecido (2)" quando já eram 9).
 */
const ALLOWLISTED_CALL_SITES = new Set([
  "apps/api/src/modules/integrations/integrations-webhook.controller.ts",
  "apps/api/src/modules/integrations/calendar-connections/calendar-connections.service.ts",
  "apps/api/src/modules/integrations/integrations.service.ts",
  "infra/temporal/src/activities.ts",
  // Fase 1 do doc 14 (LGPD): a varredura de retenção precisa descobrir QUAIS organizações
  // ligaram alguma política antes de saber em quais entrar — mesmo motivo de `runSlaSweep`.
  // Revisado sob o critério do CMCRM-P3-005: o único `withScheduler()` deste arquivo lê 3
  // colunas de `data_retention_policies` (organization_id, data_type, retention_days), que
  // não carrega credencial nem dado pessoal, e todo DELETE acontece depois, dentro de
  // `withTenant()` por organização. A policy cross-tenant nova (`data_retention_policies_
  // select_scheduler`, migration 0038) é de SELECT apenas.
  "infra/temporal/src/privacy/retention-sweep.ts",
  // F3 do CMIaM, M3-2: o drenador da fila de saída (`iam_logout_outbox`) precisa saber QUAIS
  // organizações têm aviso devido antes de entrar em cada uma. Revisado sob o critério do
  // CMCRM-P3-005: os dois `withScheduler()` deste arquivo (o drenador e a varredura de linhas
  // `done`/`expired`, C-1) leem **uma coluna** (`organization_id`) de linhas da fila, pela policy
  // `iam_logout_outbox_select_scheduler` (migration 0126, SELECT apenas, só `sid` opaco e contadores
  // na tabela — nenhuma credencial nem dado pessoal). Toda leitura de linha, todo update e todo
  // delete acontecem depois, dentro de `withTenant()` por organização.
  "apps/api/src/modules/cmiam-integration/cmiam-logout-outbox.service.ts",
  // F4 do CMIaM, C5: o drenador de P07 (`iam_event_outbox`) tem o mesmo desenho do anterior. O único
  // `withScheduler()` lê **uma coluna** (`organization_id`) pela policy `iam_event_outbox_select_
  // scheduler` (migration 0134, SELECT apenas; a tabela guarda só ids e códigos). Toda leitura de
  // linha, update e delete acontece depois, dentro de `withTenant()` por organização.
  "apps/api/src/modules/cmiam-integration/cmiam-product-events.service.ts",
  // CMPEX F7 (K1-CRM-B): a porta `external/cmpex/v1` descobre QUAIS organizações ligaram o par
  // (`organizacoesElegiveis`: `organizations.id`/`name` + o predicado `config->>'pairId'` de
  // `integration_settings`, pela policy `integration_settings_select_scheduler` da 0059, que já
  // existia; o segredo cifrado NUNCA é selecionado), e o drenador do outbox lê **uma coluna**
  // (`organization_id`) pela policy nova `cmpex_outbox_select_scheduler` (0161, SELECT apenas). Toda
  // leitura de linha e toda escrita acontecem depois, dentro de `withTenant()` por organização.
  "apps/api/src/modules/cmpex/cmpex-inbound.service.ts",
  "apps/api/src/modules/cmpex/cmpex-outbox-drainer.service.ts",
  // L6/F06: a retomada de documentos pendentes lê **uma coluna** (`organizations.id`) pela policy
  // que já existia (0005); a leitura dos documentos é dentro de `withTenant()` por organização.
  "apps/api/src/modules/documents/document-dispatch.ts",
  // Fase 5 do doc 14 (escopo 5): o snapshot diário de saúde do pipeline precisa saber QUAIS
  // organizações existem antes de entrar em cada uma. Revisado sob o critério do CMCRM-P3-005:
  // o único `withScheduler()` deste arquivo lê **uma coluna** (`organizations.id`) pela policy
  // `organizations_select_scheduler`, que já existia desde a migration 0005 — nenhuma policy
  // cross-tenant nova foi criada por esta fase. Toda leitura de dado de negócio e toda escrita
  // acontecem depois, dentro de `withTenant()` por organização, com a RLS da própria
  // organização ativa. Nenhuma credencial e nenhum dado pessoal passam pelo trecho cross-tenant.
  "infra/temporal/src/health/pipeline-health-snapshot.ts",
  // Fase 6 do doc 14 (escopo 1/2): o snapshot diário de saúde POR CONTA, mesma forma e mesma
  // revisão do snapshot de pipeline acima — o `withScheduler()` deste arquivo lê **uma coluna**
  // (`organizations.id`, policy `organizations_select_scheduler`, existente desde a migration
  // 0005). Nenhuma policy cross-tenant nova. Toda leitura de dado de conta e toda escrita em
  // `account_health_snapshots` acontecem dentro de `withTenant()`, por organização.
  "infra/temporal/src/health/account-health-snapshot.ts",
  // Fase 6 do doc 14 (escopo 3): varredura das análises agendadas. Revisado sob o critério do
  // CMCRM-P3-005 e REESCRITO por causa dele: a primeira versão lia `ai_analysis_schedules`
  // cross-tenant (incluindo o `prompt` escrito pelo cliente), o que exigiria uma policy
  // permissiva nova na tabela — exatamente o risco que este teste existe para barrar. A versão
  // final lê só `organizations.id` aqui e faz todo o resto dentro de `withTenant()`.
  "infra/temporal/src/ai/analysis-schedule-sweep.ts",
  // Fase 7 do doc 14 — webhook do Read.ai (integração de reunião externa): resolve a
  // organização por `config->>'webhookToken'` em `integration_settings` ANTES de existir
  // contexto de tenant (mesmo mecanismo do webhook do WhatsApp/Google/Microsoft, token opaco
  // na própria URL em vez de coluna indexada porque `integration_settings` é a estratégia
  // "generic" do catálogo, compartilhada por várias integrações). Revisado sob o critério do
  // CMCRM-P3-005 (migration 0059, `integration_settings_select_scheduler`, policy nova): a
  // única leitura cross-tenant seleciona `organization_id` e `secret_ciphertext` — o segundo é
  // SEMPRE ciphertext AES-256-GCM (nunca o segredo em claro), mesmo precedente já aceito para
  // `integration_watches.client_state_encrypted` em `integrations-webhook.controller.ts`
  // (Microsoft) logo abaixo. A assinatura HMAC do corpo é a autenticação real do request; o
  // token só resolve QUAL organização decifrar.
  "apps/api/src/modules/integrations/readai/read-ai-webhook.controller.ts",
  // Fase 7 do doc 14 — digest proativo do Meu Dia: mesma forma e mesma revisão do sweep de
  // Análise de IA acima (`analysis-schedule-sweep.ts`), copiada de propósito. O único
  // `withScheduler()` deste arquivo lê **uma coluna** (`organizations.id`, policy
  // `organizations_select_scheduler`, existente desde a migration 0005) — nenhuma policy
  // cross-tenant nova. Toda leitura de `today_digest_preferences`/`daily_briefings`/
  // `integration_custom_email_connections` e toda escrita acontecem dentro de `withTenant()`,
  // um tenant por vez, com a RLS da própria organização ativa.
  "infra/temporal/src/ai/daily-digest-sweep.ts",
  // F3 do doc 16: a porta de máquina que o PreSales chama resolve a ORGANIZAÇÃO a partir do
  // `demand_ref` antes de existir tenant — o mesmo problema dos webhooks do Read.ai e do
  // WhatsApp já na lista, e a mesma solução. Revisado sob o critério do CMCRM-P3-005: o único
  // `withScheduler()` deste arquivo lê 7 colunas de `presales_demands` (id, organization_id,
  // opportunity_id, demand_ref, remote_status, remote_state_at, sent_by_user_id) pela policy
  // `presales_demands_select_scheduler` criada na migration 0075 — nenhuma delas é credencial
  // nem dado pessoal (o envelope, que carrega o retrato comercial, é lido depois, já dentro de
  // `withTenant()`). Toda escrita acontece dentro de `withTenant()` com a organização resolvida.
  //
  // F6 do doc 16: o mesmo arquivo ganhou um SEGUNDO uso, e ele é a decisão de segurança daquela
  // fase. Os três caminhos do caminho secundário (`GET /companies/search`, `POST /companies`,
  // `POST /opportunities`) não têm `demand_ref` — não existe demanda ainda —, então a organização
  // não pode ser derivada de nada: ela é DECLARADA no cabeçalho `X-Crm-Organization-Id` e
  // conferida contra as organizações que JÁ EXERCERAM O PAR — as que mandaram ao menos uma
  // demanda por ele. Essa conferência é o segundo `withScheduler()`, e ele lê UMA coluna de
  // `presales_demands` (`organization_id`, pela MESMA policy da 0075 que o primeiro uso já usa) e
  // duas de `organizations` (`id`, `name`, por `organizations_select_scheduler`, anterior a esta
  // frente). **Nenhuma superfície de leitura nova foi aberta, e nenhuma policy foi criada.**
  // Nenhuma dessas colunas é credencial ou dado pessoal, e o envelope da demanda — que carrega o
  // retrato comercial — não é tocado. Sem organização declarada e com mais de uma elegível, a
  // porta RECUSA (409) em vez de escolher: escrever numa organização arbitrária porque a chave do
  // par é válida é exatamente o alcance que esta allowlist existe para impedir.
  "apps/api/src/modules/presales-inbound/presales-inbound.service.ts",
  // CMCRM-050, D-AUTOMACOES (dono 09/11/2026, migrations 0113/0114): o sweep do motor de
  // automações precisa saber QUAIS organizações existem antes de entrar em cada uma — mesma
  // forma e mesma revisão dos sweeps de saúde de pipeline/conta e do digest diário acima.
  // Revisado sob o critério do CMCRM-P3-005: o único `withScheduler()` deste arquivo lê
  // **uma coluna** (`organizations.id`, policy `organizations_select_scheduler`, existente
  // desde a migration 0005) — nenhuma policy cross-tenant nova (as migrations 0113/0114 só
  // criam RLS padrão por `organization_id = current_org_id()`, sem variante
  // `_select_scheduler`). Toda leitura de `automation_runs`/`automation_rules`/`tasks`/
  // `notifications`/`custom_field_values`/`users`/`integration_custom_email_connections` e
  // toda escrita acontecem dentro de `withTenant()`, um tenant por vez, com a RLS da própria
  // organização ativa — nenhuma delas é lida ou escrita cross-tenant.
  "infra/temporal/src/automations/sweep.ts",
  // A-C-03 (CRM-J, dono 06/12/2026): o descarte do acúmulo de `automation_runs` pendentes roda UMA
  // vez, antes de ligar o schedule do sweep acima, e precisa listar as organizações para entrar em
  // cada uma — a mesma pergunta do sweep, sem helper compartilhado hoje. Revisado sob o critério do
  // CMCRM-P3-005: o único `withScheduler()` deste arquivo lê **uma coluna** (`organizations.id`,
  // policy `organizations_select_scheduler`, existente desde a migration 0005) — nenhuma policy
  // cross-tenant nova. A contagem e o UPDATE (`pendente` -> `falhou`) acontecem dentro de
  // `withTenant()`, um tenant por vez, com a RLS da própria organização. Entrou por justificativa
  // aqui e não por reescrita: o arquivo só existe para esta leitura de uma coluna; apontá-lo ao
  // sweep criaria dependência circular de módulo sem reduzir a superfície.
  "infra/temporal/src/automations/discard-backlog.ts",
  // Esquecimento com volume (26/12/2026): o aviso de troca de texto parada precisa nascer sem o
  // worker e sem ninguém abrir o sino, então a API enumera as organizações. O único
  // `withScheduler()` deste arquivo lê **uma coluna** (`organizations.id`, policy
  // `organizations_select_scheduler`, da migration 0005): nenhuma policy nova. O trabalho parado é
  // lido e o aviso é gravado dentro de `withTenant()`, por organização.
  "apps/api/src/modules/health/health-readiness.service.ts",
  // L8 (Radar): o coletor precisa saber quais organizações existem. Lê só `organizations.id`, pela
  // policy `organizations_select_scheduler` (0005); o resto é `withTenant()` por organização.
  "apps/api/src/modules/shared/scheduled-organizations.ts",
  // R10 (mensagens e avisos de esquecimento ao CMPCP): o mesmo ponto único, do lado do worker. Lê
  // só `organizations.id`, pela policy `organizations_select_scheduler` (0005).
  "infra/temporal/src/shared/scheduled-organizations.ts",
]);

const SKIP_DIR_NAMES = new Set(["node_modules", "dist", ".turbo"]);

function listTsFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry)) continue;
    const full = path.join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      files.push(...listTsFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".spec.ts") && !entry.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

describe("withScheduler(): allowlist de call sites (CMCRM-P3-005)", () => {
  it("nenhum arquivo fora dos já revisados chama withScheduler()", () => {
    const roots = ["apps/api/src", "infra/temporal/src"];
    const offenders: string[] = [];
    for (const root of roots) {
      const files = listTsFiles(path.join(repoRoot, root));
      for (const file of files) {
        const relative = path.relative(repoRoot, file).split(path.sep).join("/");
        const content = readFileSync(file, "utf-8");
        if (/withScheduler\(/.test(content) && !ALLOWLISTED_CALL_SITES.has(relative)) {
          offenders.push(relative);
        }
      }
    }
    expect(
      offenders,
      `novo uso de withScheduler() fora da allowlist revisada na Fase 3 (avalie o risco cross-tenant antes de adicionar): ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("a allowlist não ficou desatualizada — todos os arquivos listados ainda chamam withScheduler() de verdade", () => {
    const stale: string[] = [];
    for (const relative of ALLOWLISTED_CALL_SITES) {
      const content = readFileSync(path.join(repoRoot, relative), "utf-8");
      if (!/withScheduler\(/.test(content)) stale.push(relative);
    }
    expect(stale, `remova da allowlist (não usa mais withScheduler): ${stale.join(", ")}`).toEqual(
      [],
    );
  });
});
