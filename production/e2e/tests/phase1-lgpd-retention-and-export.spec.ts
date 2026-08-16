import "dotenv/config";
import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 1 do plano de produção (doc 14 §2 item 4 e 5) — os dois critérios de aceite de LGPD:
 *
 *  1. "Expurgo roda e apaga dado real de teste; audit_log registra a operação."
 *  2. "Export gera arquivo íntegro" (a metade "reimportável" é provada por
 *     `apps/api/test/integration/tenant-export-roundtrip.spec.ts`, que faz a volta completa
 *     entre dois bancos reais).
 *
 * As linhas de auditoria são inseridas com `created_at` no passado pelo MESMO pool/role
 * `cmcrm_app` que a aplicação usa (nunca bypass de RLS) — mesma técnica e mesma justificativa
 * de `sla-reassignment.spec.ts`: não existe, nem deveria existir, uma funcionalidade de
 * produto para "fingir que faz 400 dias", e esperar 400 dias de relógio não é teste.
 *
 * O expurgo em si é 100% real: o botão dispara o workflow no Temporal, que roda no worker, que
 * abre o pool da role dedicada `cmcrm_retention` — a única com DELETE em `audit_log`.
 */
const stamp = Date.now();
const adminEmail = `admin@fase1-lgpd-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase1 LGPD ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

async function readAccessToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(token).toBeTruthy();
  return token as string;
}

test("retenção expurga dado real, registra em audit_log, e a exportação sai íntegra", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase1 LGPD", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "22.333.444/0001-55",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe LGPD" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();
  const { organizationId } = (await bootstrapResponse.json()) as { organizationId: string };

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
  const token = await readAccessToken(page);

  // --- Dado real, antigo, para o expurgo ter o que apagar --------------------------------
  const db = createDb(createPool(process.env.APP_DATABASE_URL as string, 2));
  const antigo = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const recente = new Date().toISOString();
  try {
    await withTenant(db, { organizationId }, async (trx) => {
      await trx
        .insertInto("audit_log")
        .values([
          {
            organization_id: organizationId,
            action: "insert",
            entity_table: "companies",
            entity_id: organizationId,
            changes: JSON.stringify({ old: null, new: { nota: "linha antiga 1" } }),
            created_at: antigo,
          },
          {
            organization_id: organizationId,
            action: "update",
            entity_table: "companies",
            entity_id: organizationId,
            changes: JSON.stringify({ old: null, new: { nota: "linha antiga 2" } }),
            created_at: antigo,
          },
          {
            organization_id: organizationId,
            action: "insert",
            entity_table: "companies",
            entity_id: organizationId,
            changes: JSON.stringify({ old: null, new: { nota: "linha recente" } }),
            created_at: recente,
          },
        ])
        .execute();
    });

    const antesDoExpurgo = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("audit_log").selectAll().execute(),
    );
    const antigasAntes = antesDoExpurgo.filter(
      (row) => new Date(row.created_at).getTime() < Date.now() - 300 * 86_400_000,
    );
    expect(antigasAntes.length).toBe(2);

    // --- Política de retenção configurada pela UI ----------------------------------------
    await page.goto("/app/admin/data-retention");
    const linhaAuditoria = page.getByRole("row", { name: /Trilha de auditoria/ });
    await expect(linhaAuditoria).toBeVisible();
    await linhaAuditoria.getByLabel("Prazo de retenção de Trilha de auditoria").fill("30");
    await linhaAuditoria.getByRole("button", { name: "Ativar" }).click();
    await expect(linhaAuditoria.getByText("Ativa")).toBeVisible({ timeout: 15_000 });

    // --- Expurgo real, via Temporal ------------------------------------------------------
    await page.getByRole("button", { name: "Executar expurgo agora" }).click();
    await expect(page.getByText("Resultado da varredura")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/audit_log/)).toBeVisible();

    // --- Critério: o dado antigo sumiu, o recente ficou, e a operação está na trilha ------
    const depoisDoExpurgo = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("audit_log").selectAll().execute(),
    );
    const antigasDepois = depoisDoExpurgo.filter(
      (row) => new Date(row.created_at).getTime() < Date.now() - 300 * 86_400_000,
    );
    expect(antigasDepois.length).toBe(0);
    expect(
      depoisDoExpurgo.some((row) => JSON.stringify(row.changes).includes("linha recente")),
    ).toBe(true);

    const registroDoExpurgo = depoisDoExpurgo.find((row) => row.action === "retention_purge");
    expect(registroDoExpurgo).toBeTruthy();
    expect(registroDoExpurgo?.entity_table).toBe("audit_log");
    expect(JSON.stringify(registroDoExpurgo?.changes)).toContain("deletedCount");
  } finally {
    await db.destroy();
  }

  // --- Exportação: arquivo íntegro, checksum conferido ------------------------------------
  const exportResponse = await page.request.get(`${apiBase}/privacy/export`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(exportResponse.status()).toBe(200);
  expect(exportResponse.headers()["content-disposition"]).toContain("attachment");

  const file = (await exportResponse.json()) as {
    manifest: {
      format: string;
      organizationId: string;
      checksumSha256: string;
      totalRows: number;
      excludedTables: Record<string, string>;
    };
    data: Record<string, Record<string, unknown>[]>;
  };
  expect(file.manifest.format).toBe("cmcrm-tenant-export");
  expect(file.manifest.organizationId).toBe(organizationId);
  expect(file.manifest.totalRows).toBeGreaterThan(0);

  // Mesma canonicalização do servidor (tabelas na ordem do contrato, chaves ordenadas).
  const TABLE_ORDER = Object.keys(file.data);
  const canonical = JSON.stringify(
    Object.fromEntries(
      TABLE_ORDER.map((table) => [
        table,
        (file.data[table] ?? []).map((row) => {
          const sorted: Record<string, unknown> = {};
          for (const key of Object.keys(row).sort()) sorted[key] = row[key];
          return sorted;
        }),
      ]),
    ),
  );
  expect(createHash("sha256").update(canonical).digest("hex")).toBe(file.manifest.checksumSha256);

  // O arquivo sai do sistema: credencial de integração nunca entra nele.
  expect(Object.keys(file.data)).not.toContain("integration_connections");
  expect(file.manifest.excludedTables.integration_connections).toBeTruthy();

  // O tenant exportado contém o próprio usuário administrador e os perfis de sistema da
  // organização. São **5** desde a Fase 3 do doc 14: "Diretor Comercial" nasceu junto com a segunda
  // alçada de aprovação, porque sem alguém que possua `approvals.decide.exception` a faixa de
  // exceção seria inalcançável.
  expect(file.data.users?.length).toBeGreaterThanOrEqual(1);
  expect(file.data.permission_profiles?.length).toBe(5);

  /**
   * Fase 3 do doc 14: a configuração por organização criada nesta fase **sai no export**. Sem isto,
   * um tenant reimportado cai exatamente no estado que a fase corrigiu — sem `approval_tiers`, o
   * teto de auto-aprovação é 0 e nenhuma alçada é decidível. Guardado também por
   * `tenant-export-completeness.spec.ts`, que falha para qualquer tabela de tenant não classificada.
   */
  expect(file.data.approval_tiers?.length).toBe(3);
  expect(file.data.taxonomy_terms?.length).toBeGreaterThan(0);

  /**
   * E as tabelas que carregam credencial cifrada **não** saem: o ciphertext é cifrado com a chave
   * GLOBAL da instalação, então um arquivo de export fora do perímetro com aquela chave reutilizada
   * por todos os tenants é o risco que motivou excluir as tabelas de integração na Fase 1.
   */
  expect(file.data.ai_credentials).toBeUndefined();
  expect(file.data.integration_settings).toBeUndefined();
});

/**
 * Direito ao esquecimento de ponta a ponta, incluindo a parte que a revisão de segurança desta
 * fase apontou como ALTO: `audit_log_capture()` grava `to_jsonb(old)`, ou seja, a LINHA
 * INTEIRA. Sem redigir a trilha, o nome, os e-mails e os telefones do titular continuavam no
 * ledger depois do pedido "concluído" — e ainda saíam no arquivo de exportação. Este teste
 * falha se essa correção for revertida.
 */
test("esquecimento anonimiza o titular e remove o dado pessoal também da trilha de auditoria", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);

  const forgetStamp = Date.now();
  const forgetAdmin = `admin@fase1-esquecer-${forgetStamp}.test`;
  const orgName = `Fase1 Esquecer ${forgetStamp}`;
  const nomeTitular = `Titular Esquecivel ${forgetStamp}`;
  const emailTitular = `titular+${forgetStamp}@exemplo.test`;

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Esquecer", email: forgetAdmin, senha: adminPassword },
      organization: {
        nomeExibicao: orgName,
        razaoSocial: `${orgName} Ltda`,
        cnpj: "44.555.666/0001-77",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Esquecer" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();
  const { organizationId } = (await bootstrap.json()) as { organizationId: string };

  const db = createDb(createPool(process.env.APP_DATABASE_URL as string, 2));
  try {
    // Pessoa real com dado pessoal. O INSERT dispara o trigger de auditoria (migration 0013),
    // então o nome e o e-mail já entram no ledger antes de qualquer pedido — que é exatamente
    // a situação que o esquecimento precisa resolver.
    const person = await withTenant(db, { organizationId }, (trx) =>
      trx
        .insertInto("people")
        .values({
          organization_id: organizationId,
          name: nomeTitular,
          emails: [emailTitular],
          phones: ["+5511988887777"],
        })
        .returning("id")
        .executeTakeFirstOrThrow(),
    );

    const trilhaAntes = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("audit_log").selectAll().where("entity_id", "=", person.id).execute(),
    );
    expect(trilhaAntes.length).toBeGreaterThan(0);
    expect(JSON.stringify(trilhaAntes)).toContain(nomeTitular);

    await page.goto("/login");
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
    await page.locator("#username").fill(forgetAdmin);
    await page.locator("#kc-login").click();
    await page.locator("#password").fill(adminPassword);
    await page.locator("#kc-login").click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });

    // Pedido registrado pela UI e executado como segundo passo consciente.
    await page.goto("/app/admin/data-retention");
    await page.getByRole("tab", { name: "Pedidos de titular" }).click();
    await page.getByRole("button", { name: "Registrar pedido de titular" }).click();
    await page.locator("#dsr-query").fill(nomeTitular);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.getByRole("button", { name: "Registrar pedido", exact: true }).click();

    const linha = page.getByRole("row", { name: new RegExp(nomeTitular) });
    await expect(linha.getByText("Pendente")).toBeVisible({ timeout: 15_000 });
    await linha.getByRole("button", { name: "Executar (irreversível)" }).click();
    await expect(linha.getByText("Concluído")).toBeVisible({ timeout: 30_000 });

    // 1. o cadastro foi anonimizado
    const depois = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("people")
        .select(["name", "emails", "phones", "anonymized_at"])
        .where("id", "=", person.id)
        .executeTakeFirstOrThrow(),
    );
    expect(depois.name).not.toContain(nomeTitular);
    expect(depois.emails).toEqual([]);
    expect(depois.phones).toEqual([]);
    expect(depois.anonymized_at).toBeTruthy();

    // 2. e a trilha não guarda mais o dado pessoal original.
    //
    // O recorte é deliberado: as entradas de `people` (que continham nome, e-mails e telefones
    // via `to_jsonb(old)`) somem por completo. O nome sobrevive em UM lugar — as entradas de
    // `data_subject_requests`, porque `subject_label` é o que permite reconciliar o pedido numa
    // auditoria; um pedido de esquecimento sem identificação do titular atendido não serve como
    // prova de conformidade. Já o e-mail e o telefone não sobrevivem em lugar nenhum.
    const trilhaDepois = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("audit_log").selectAll().execute(),
    );
    const trilhaSemPedido = trilhaDepois.filter(
      (row) => row.entity_table !== "data_subject_requests",
    );
    expect(JSON.stringify(trilhaSemPedido)).not.toContain(nomeTitular);
    expect(JSON.stringify(trilhaDepois)).not.toContain(emailTitular);
    expect(trilhaDepois.some((row) => row.entity_id === person.id)).toBe(false);

    // 3. o pedido continua sendo a prova de conformidade, com o que foi feito
    const pedido = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("data_subject_requests").selectAll().executeTakeFirstOrThrow(),
    );
    expect(pedido.status).toBe("concluido");
    expect(pedido.subject_label).toBe(nomeTitular);
    expect(JSON.stringify(pedido.result)).toContain("auditEntriesDeleted");
  } finally {
    await db.destroy();
  }
});
