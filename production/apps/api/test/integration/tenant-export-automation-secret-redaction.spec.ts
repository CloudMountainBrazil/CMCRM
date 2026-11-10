import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { DataExportService } from "../../src/modules/privacy/data-export.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

// Onda 3 (D-AUTOMACOES, dono 09/11/2026): `chamar_webhook` cifra o segredo com `encryptSecret`
// — mesma guarda de `automations.spec.ts`/`readai-webhook.spec.ts`.
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/**
 * Achado da continuação da Fase 4 (D-AUTOMACOES, 10/11/2026, contrato f4-cmcrm-fix2): com
 * `automation_rules` EXPORTADA (migrations 0113/0114, ver o comentário dela em
 * `EXPORTED_TABLES`), a exportação do tenant passou a levar `action_payload.secretEncrypted` —
 * o ciphertext do segredo HMAC de `chamar_webhook`, cifrado com a chave GLOBAL da instalação
 * (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`). Mesma classe já corrigida para
 * `organizations.ai_byo_api_key_ciphertext` (Fase 1) e para `audit_log.changes` (migration
 * 0090): ciphertext fora do perímetro, com chave reutilizada por toda a instalação.
 *
 * A correção (`tenant-export.ts`, `redactAutomationRuleRow`) troca o VALOR por um marcador,
 * nunca remove a chave — mesmo padrão já existente para `audit_log`. Este teste prova as duas
 * metades: o ciphertext nunca aparece no arquivo exportado, e o restante do payload (`url`)
 * continua visível.
 */
describe("exportação do tenant: redige o segredo de webhook em automation_rules", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let rules: AutomationRulesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("export-automation-secret");
    user = await createSyntheticUser(org, "admin@export-automation-secret.test", "org_admin");
    rules = new AutomationRulesService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("export não leva o ciphertext de secretEncrypted, só o marcador de redação", async () => {
    const created = await rules.create(tenantOf(org, user), {
      name: "Avisa ERP por webhook",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "chamar_webhook",
      actionPayload: {
        url: "https://erp.exemplo.com/webhooks/cmcrm",
        secret: "segredo-hmac-export-nao-deve-aparecer",
      },
    });

    // Lê o ciphertext REAL gravado no banco (bypass da própria redação da API em GET/list) —
    // é contra ele, o que de fato está na coluna e o que um `select *` levaria, que o export
    // precisa ser verificado — não contra o texto puro do segredo.
    const rawRow = await getMigratorDb()
      .selectFrom("automation_rules")
      .select(["action_payload"])
      .where("id", "=", created.id)
      .executeTakeFirstOrThrow();
    const ciphertext = (rawRow.action_payload as { secretEncrypted?: string }).secretEncrypted;
    expect(ciphertext).toBeTruthy();

    const service = new DataExportService(getAppDb());
    const file = await service.exportTenant(tenantOf(org, user));

    const exportedRule = file.data.automation_rules?.find((row) => row.id === created.id);
    expect(exportedRule).toBeDefined();
    const exportedPayload = exportedRule?.action_payload as Record<string, unknown>;

    // A prova central: o ciphertext nunca aparece em NENHUM lugar do bloco exportado.
    expect(JSON.stringify(file.data)).not.toContain(ciphertext as string);
    // Troca o VALOR, nunca remove a chave — mesma garantia que `redactAuditLogRow` já dá para
    // `audit_log`: o arquivo continua documentando que a regra tem um webhook configurado.
    expect(exportedPayload).toHaveProperty("secretEncrypted");
    expect(exportedPayload.secretEncrypted).toBe("[redigido na exportação]");
    expect(exportedPayload.url).toBe("https://erp.exemplo.com/webhooks/cmcrm");
  });
});
