import { randomBytes } from "node:crypto";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { enqueueAutomationRuns } from "../../src/modules/automations/automation-enqueue.js";
import { CustomFieldDefinitionsService } from "../../src/modules/custom-fields/custom-field-definitions.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

// Onda 3 (D-AUTOMACOES, dono 09/11/2026): `chamar_webhook` cifra o segredo com `encryptSecret`
// — mesma guarda de `readai-webhook.spec.ts` (gera uma chave de teste se o ambiente não tiver).
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/**
 * U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026). `AutomationRulesService`
 * instanciado direto com `getAppDb()` (role `cmcrm_app`, RLS forçado) — mesmo caminho de
 * `custom-fields.spec.ts` (onda 1): provar isolamento por um filtro de `WHERE` na aplicação
 * não provaria nada sobre a RLS real das migrations 0113/0114.
 */
describe("automations (U-CRMB-22 onda 2)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let userA: SyntheticUser;
  let userB: SyntheticUser;
  let companyA: string;
  let rules: AutomationRulesService;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("qaf3-auto-a");
    orgB = await createSyntheticOrg("qaf3-auto-b");
    userA = await createSyntheticUser(orgA, "admin@qaf3-auto-a.test", "org_admin");
    userB = await createSyntheticUser(orgB, "admin@qaf3-auto-b.test", "org_admin");
    companyA = await createSyntheticCompany(orgA, "Empresa A (QA F3 automação)");
    rules = new AutomationRulesService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  /** RLS força `current_org_id()` — sem `withTenant`, a leitura de `automation_runs` sempre vem vazia, mesmo com `.where()` certo. */
  async function countRunsForRule(ruleId: string): Promise<number> {
    const rows = await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      trx.selectFrom("automation_runs").select(["id"]).where("rule_id", "=", ruleId).execute(),
    );
    return rows.length;
  }

  it("RLS: organização B não lê nem lista regra da organização A", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Tarefa de boas-vindas",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "criar_tarefa",
      actionPayload: { title: "Ligar para a empresa nova" },
    });

    await expect(rules.findById(tenantOf(orgB, userB), rule.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const listB = await rules.list(tenantOf(orgB, userB), "company");
    expect(listB.map((r) => r.id)).not.toContain(rule.id);
  });

  it("data que anda dispara pelo dia da empresa; a prévia preenche o título; peça de outro tipo é 400", async () => {
    const definitions = new CustomFieldDefinitionsService(getAppDb());
    const campo = await definitions.create(tenantOf(orgA, userA), {
      entityType: "company",
      key: "renovacao",
      label: "Renovação",
      fieldType: "date",
    } as never);
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    );
    const titulo = "Ligar para \uE000empresa\uE001";
    const nova = {
      name: "Renovação chegando",
      entityType: "company" as const,
      triggerType: "registro_criado" as const,
      condition: { field: `custom:${campo.id}`, op: "next_days" as const, value: 7 },
      actionType: "criar_tarefa" as const,
    };
    const rule = await rules.create(tenantOf(orgA, userA), {
      ...nova,
      actionPayload: { title: titulo },
    });
    const run = (token: string, data: string) =>
      withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
        enqueueAutomationRuns(trx, orgA.id, {
          entityType: "company",
          entityId: companyA,
          triggerType: "registro_criado",
          snapshot: { [`custom:${campo.id}`]: data },
          dedupeToken: token,
          triggerEvent: "company.created",
        }),
      );
    await run("antiga", "2020-01-01");
    expect(await countRunsForRule(rule.id)).toBe(0);
    await run("hoje", hoje);
    expect(await countRunsForRule(rule.id)).toBe(1);

    const previa = await rules.simulate(tenantOf(orgA, userA), {
      entityType: "company",
      triggerType: "registro_criado",
      entityId: companyA,
      taskTitle: titulo,
    });
    expect(previa.tarefa?.titulo).toBe("Ligar para Empresa A (QA F3 automação)");
    await expect(
      rules.create(tenantOf(orgA, userA), {
        ...nova,
        actionPayload: { title: "\uE000valor\uE001" },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("condição falsa: enqueueAutomationRuns não grava run nenhum para a regra", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Só para empresa do setor indústria",
      entityType: "company",
      triggerType: "registro_criado",
      condition: { field: "sector", op: "eq", value: "industria" },
      actionType: "criar_tarefa",
      actionPayload: { title: "Revisar empresa industrial" },
    });

    // Nota: `enqueueAutomationRuns` avalia TODAS as regras candidatas de (org, entityType,
    // triggerType) — nesta suíte, a regra do teste anterior (condição nula, sempre verdadeira)
    // também é candidata e É enfileirada; por isso a asserção certa é sobre O RUN DESTA
    // regra especificamente, nunca sobre `result.enqueued` agregado.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, {
        entityType: "company",
        entityId: companyA,
        triggerType: "registro_criado",
        snapshot: { sector: "servicos" },
        dedupeToken: "automations-spec-condicao-falsa",
        triggerEvent: "company.created",
      }),
    );

    expect(await countRunsForRule(rule.id)).toBe(0);
  });

  it("enfileirar o mesmo disparo duas vezes cria só UM automation_runs (idempotency_key UNIQUE)", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Toda empresa nova (teste idempotência)",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "criar_tarefa",
      actionPayload: { title: "Ligar para a empresa nova (idempotência)" },
    });

    const params = {
      entityType: "company" as const,
      entityId: companyA,
      triggerType: "registro_criado" as const,
      snapshot: {},
      dedupeToken: "automations-spec-dedupe-unico",
      triggerEvent: "company.created",
    };

    // Mesma nota do teste anterior: outras regras candidatas desta suíte também enfileiram
    // (`result.enqueued` agregado não isola), a asserção certa é "exatamente 1 run PARA ESTA
    // regra", chamando `enqueueAutomationRuns` duas vezes com o MESMO `dedupeToken`.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, params),
    );
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, params),
    );

    expect(await countRunsForRule(rule.id)).toBe(1);
  });

  it("bloqueio de laco: 'mudanca_campo' com origin 'automacao' nao avalia nem enfileira regra nenhuma (U-CRMB-22-RESSALVAS-MOTOR)", async () => {
    const rule = await rules.create(tenantOf(orgA, userA), {
      name: "Regra campo setor (teste laco)",
      entityType: "company",
      triggerType: "mudanca_campo",
      triggerField: "sector",
      actionType: "criar_tarefa",
      actionPayload: { title: "Revisar mudanca de setor (teste laco)" },
    });

    // 1a chamada: mudanca de campo de origem normal (usuario) - enfileira normalmente.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, {
        entityType: "company",
        entityId: companyA,
        triggerType: "mudanca_campo",
        triggerField: "sector",
        snapshot: { sector: "industria" },
        dedupeToken: "automations-spec-laco-usuario",
        triggerEvent: "company.field_changed",
      }),
    );
    expect(await countRunsForRule(rule.id)).toBe(1);

    // 2a chamada: simula o MESMO disparo reentrando porque a acao 'preencher_campo' do motor
    // reescreveu o campo 'sector' (regra "campo X -> preencher X") - dedupeToken DIFERENTE do
    // anterior (para isolar o bloqueio de origem da idempotencia por idempotency_key), origin
    // 'automacao'. Nao pode gerar um segundo run.
    await withTenant(getAppDb(), tenantOf(orgA, userA), (trx) =>
      enqueueAutomationRuns(trx, orgA.id, {
        entityType: "company",
        entityId: companyA,
        triggerType: "mudanca_campo",
        triggerField: "sector",
        snapshot: { sector: "industria" },
        dedupeToken: "automations-spec-laco-automacao",
        origin: "automacao",
        triggerEvent: "company.field_changed (preencher_campo do motor)",
      }),
    );
    expect(await countRunsForRule(rule.id)).toBe(1);
  });
});

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — ações externas
 * `chamar_webhook`/`enviar_email`. Prova central desta onda ao nível de `AutomationRulesService`
 * (a chamada de rede/SMTP real é provada em `infra/temporal/test/`): o segredo do webhook
 * NUNCA sai da API, nem cifrado — "a tela mostra 'definido'" (D-AUTOMACOES) é
 * `secretConfigured: true`, nunca `secretEncrypted`.
 */
describe("automations onda 3 — chamar_webhook/enviar_email (U-CRMB-22)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let rules: AutomationRulesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("qaf3-auto-onda3");
    user = await createSyntheticUser(org, "admin@qaf3-auto-onda3.test", "org_admin");
    rules = new AutomationRulesService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("chamar_webhook: cria com secret, GET nunca devolve o segredo (só secretConfigured)", async () => {
    const created = await rules.create(tenantOf(org, user), {
      name: "Avisa ERP por webhook",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "chamar_webhook",
      actionPayload: { url: "https://erp.exemplo.com/webhooks/cmcrm", secret: "segredo-hmac-123" },
    });
    expect(created.actionPayload.url).toBe("https://erp.exemplo.com/webhooks/cmcrm");
    expect(created.actionPayload.secretConfigured).toBe(true);
    expect(created.actionPayload).not.toHaveProperty("secret");
    expect(created.actionPayload).not.toHaveProperty("secretEncrypted");
    expect(JSON.stringify(created)).not.toContain("segredo-hmac-123");

    const found = await rules.findById(tenantOf(org, user), created.id);
    expect(found.actionPayload).not.toHaveProperty("secretEncrypted");
    expect(found.actionPayload.secretConfigured).toBe(true);

    const listed = await rules.list(tenantOf(org, user), "company");
    const sameRule = listed.find((r) => r.id === created.id);
    expect(sameRule?.actionPayload).not.toHaveProperty("secretEncrypted");
  });

  it("chamar_webhook: secret ausente na criação é rejeitado com 400", async () => {
    await expect(
      rules.create(tenantOf(org, user), {
        name: "Webhook sem segredo",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "chamar_webhook",
        actionPayload: { url: "https://erp.exemplo.com/webhooks/sem-segredo" },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("chamar_webhook: url sem protocolo http/https é rejeitada com 400 (nunca resolve o host aqui)", async () => {
    await expect(
      rules.create(tenantOf(org, user), {
        name: "Webhook com url inválida",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "chamar_webhook",
        actionPayload: { url: "sftp://erp.exemplo.com/x", secret: "segredo" },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("chamar_webhook: update sem `secret` mantém a assinatura configurada (não apaga o segredo gravado)", async () => {
    const created = await rules.create(tenantOf(org, user), {
      name: "Webhook a ser editado",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "chamar_webhook",
      actionPayload: { url: "https://erp.exemplo.com/webhooks/v1", secret: "segredo-original" },
    });

    const updated = await rules.update(tenantOf(org, user), created.id, {
      actionPayload: { url: "https://erp.exemplo.com/webhooks/v2" },
    });
    expect(updated.actionPayload.url).toBe("https://erp.exemplo.com/webhooks/v2");
    expect(updated.actionPayload.secretConfigured).toBe(true);
  });

  it("chamar_webhook: criar regra nova sem NENHUM segredo já gravado (nem no payload) é rejeitado com 400", async () => {
    await expect(
      rules.create(tenantOf(org, user), {
        name: "Webhook sem segredo nenhum",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "chamar_webhook",
        actionPayload: { url: "https://erp.exemplo.com/webhooks/v4", secret: "" },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("enviar_email: actionPayload incompleto é rejeitado com 400; completo é aceito", async () => {
    await expect(
      rules.create(tenantOf(org, user), {
        name: "E-mail sem assunto",
        entityType: "lead",
        triggerType: "registro_criado",
        actionType: "enviar_email",
        actionPayload: { to: "equipe@exemplo.com", body: "novo lead chegou" },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const created = await rules.create(tenantOf(org, user), {
      name: "Avisa equipe por e-mail",
      entityType: "lead",
      triggerType: "registro_criado",
      actionType: "enviar_email",
      actionPayload: {
        to: "equipe@exemplo.com",
        subject: "Novo lead",
        body: "Um novo lead chegou.",
      },
    });
    expect(created.actionPayload).toEqual({
      to: "equipe@exemplo.com",
      subject: "Novo lead",
      body: "Um novo lead chegou.",
    });
  });
});

/**
 * U-CRMB-22-RESSALVA-NULL (QA F3 fix2, dono agent-master, 09/11/2026). `preencher_campo`
 * passou a reaproveitar a MESMA `coerceCustomFieldValue` do formulário
 * (`custom-field-write.ts`) em vez da implementação própria que existia em
 * `AutomationRulesService.coercePreencherCampoValue` — aquela duplicava o switch sem o
 * guard de objeto/array e sem tratar `null`. Reverter a correção (voltar a
 * `coercePreencherCampoValue` com `String(rawValue)` cru) faz os dois primeiros `it` abaixo
 * falharem: objeto deixaria de ser 400, e `null` em campo obrigatório deixaria de ser 400
 * (viraria `valueText: "null"` persistido). O terceiro `it` prova que `null` em campo NÃO
 * obrigatório continua aceito como "limpar" — mesmo comportamento de antes, agora pela
 * mesma função compartilhada.
 */
describe("automations — preencher_campo usa coerceCustomFieldValue compartilhada (QA F3 fix2)", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let rules: AutomationRulesService;
  let definitions: CustomFieldDefinitionsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("qaf3-auto-fix2");
    user = await createSyntheticUser(org, "admin@qaf3-auto-fix2.test", "org_admin");
    rules = new AutomationRulesService(getAppDb());
    definitions = new CustomFieldDefinitionsService(getAppDb());
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("preencher_campo: valor objeto/array é 400, nunca '[object Object]' persistido", async () => {
    const def = await definitions.create(tenantOf(org, user), {
      entityType: "company",
      key: "observacao_automacao",
      label: "Observação (automação)",
      fieldType: "text",
    });

    await expect(
      rules.create(tenantOf(org, user), {
        name: "Preenche observação com objeto malformado",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "preencher_campo",
        actionPayload: { fieldDefinitionId: def.id, value: { foo: "bar" } },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      rules.create(tenantOf(org, user), {
        name: "Preenche observação com array malformado",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "preencher_campo",
        actionPayload: { fieldDefinitionId: def.id, value: [1, 2] },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("preencher_campo: null em campo personalizado OBRIGATÓRIO é 400", async () => {
    const def = await definitions.create(tenantOf(org, user), {
      entityType: "company",
      key: "campo_obrigatorio_automacao",
      label: "Campo obrigatório (automação)",
      fieldType: "text",
      required: true,
    });

    await expect(
      rules.create(tenantOf(org, user), {
        name: "Limpa campo obrigatório",
        entityType: "company",
        triggerType: "registro_criado",
        actionType: "preencher_campo",
        actionPayload: { fieldDefinitionId: def.id, value: null },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("preencher_campo: null em campo NÃO obrigatório é aceito — payload salvo já vem pronto para o executor limpar o valor", async () => {
    const def = await definitions.create(tenantOf(org, user), {
      entityType: "company",
      key: "campo_opcional_automacao",
      label: "Campo opcional (automação)",
      fieldType: "text",
    });

    const created = await rules.create(tenantOf(org, user), {
      name: "Limpa campo opcional",
      entityType: "company",
      triggerType: "registro_criado",
      actionType: "preencher_campo",
      actionPayload: { fieldDefinitionId: def.id, value: null },
    });

    // `executePreencherCampo` (infra/temporal/src/automations/actions.ts) faz upsert direto
    // destas 5 colunas no payload salvo — todas null já é o "limpar", sem reabrir decisão.
    expect(created.actionPayload).toEqual({
      fieldDefinitionId: def.id,
      valueText: null,
      valueNumber: null,
      valueDate: null,
      valueBoolean: null,
      valueOptionId: null,
    });

    const found = await rules.findById(tenantOf(org, user), created.id);
    expect(found.actionPayload).toEqual(created.actionPayload);
  });
});
