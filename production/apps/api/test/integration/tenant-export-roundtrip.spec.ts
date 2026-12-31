import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { createDb, createPool, decifrarTexto } from "db";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { exportarTenant } from "../helpers/export.js";
import { canonicalizeExportData } from "../../src/modules/privacy/tenant-export.js";

/**
 * Fase 1 do doc 14, critério de aceite "Export gera arquivo íntegro E REIMPORTÁVEL". Um dump
 * que ninguém consegue carregar de volta cumpre metade do requisito, então este teste faz a
 * volta inteira, com dois bancos Postgres reais:
 *
 *   banco ORIGEM  --(escreverExportacao)-->  arquivo .json  --(import-tenant-export.ts)-->  banco DESTINO
 *
 * e compara as contagens tabela a tabela no fim. O caminho crítico que ele cobre e que nenhum
 * teste de unidade pegaria: a ORDEM de inserção respeitar as chaves estrangeiras, e o vínculo
 * circular de `users` (que aponta para `teams`/`permission_profiles`, criadas depois dela)
 * ser religado no segundo passo do importador.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.resolve(here, "../../../../packages/db/migrations");
const dbPackageDir = path.resolve(here, "../../../../packages/db");
const sourceDbName = "cmcrm_test_export_origem";
const targetDbName = "cmcrm_test_export_destino";
const legacyTargetDbName = "cmcrm_test_export_destino_antigo";

function adminUrl(): string {
  const base = process.env.MIGRATOR_DATABASE_URL;
  if (!base) throw new Error("MIGRATOR_DATABASE_URL ausente");
  return base;
}

function urlFor(dbName: string): string {
  const url = new URL(adminUrl());
  url.pathname = `/${dbName}`;
  return url.toString();
}

async function createFreshDatabase(name: string): Promise<void> {
  const admin = new Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${name} with (force)`);
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }
  const db = createDb(createPool(urlFor(name), 1));
  try {
    const migrator = new Migrator({
      db,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const { error } = await migrator.migrateToLatest();
    expect(error).toBeUndefined();
  } finally {
    await db.destroy();
  }
}

async function dropDatabase(name: string): Promise<void> {
  const admin = new Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${name} with (force)`);
  } finally {
    await admin.end();
  }
}

const exportFilePath = path.join(tmpdir(), `cmcrm-export-roundtrip-${Date.now()}.json`);

describe("exportação do tenant: íntegra e reimportável", () => {
  let organizationId: string;
  let automationRuleId: string;

  beforeAll(async () => {
    await createFreshDatabase(sourceDbName);
    await createFreshDatabase(targetDbName);

    const client = new Client({ connectionString: urlFor(sourceDbName) });
    await client.connect();
    try {
      organizationId = (
        await client.query(
          "insert into organizations (name, slug) values ('Export Roundtrip', 'export-roundtrip') returning id",
        )
      ).rows[0].id as string;

      const teamId = (
        await client.query(
          "insert into teams (organization_id, name) values ($1, 'Equipe Export') returning id",
          [organizationId],
        )
      ).rows[0].id as string;

      const profileId = (
        await client.query(
          `insert into permission_profiles (organization_id, slug, name, capabilities, is_system)
           values ($1, 'executivo-comercial', 'Executivo Comercial', '["business.write"]'::jsonb, true) returning id`,
          [organizationId],
        )
      ).rows[0].id as string;
      // CMIaM F1 (migration 0122): sem `data_scope` o default do banco é `own`. O de sistema
      // grava `legacy` explícito; o personalizado sem a coluna nasce `own`.
      await client.query("update permission_profiles set data_scope = 'legacy' where id = $1", [
        profileId,
      ]);
      await client.query(
        `insert into permission_profiles (organization_id, slug, name, capabilities, is_system)
         values ($1, 'perfil-novo', 'Perfil Novo', '["business.write"]'::jsonb, false)`,
        [organizationId],
      );

      // Usuário com os DOIS vínculos que criam a circularidade de FK no import.
      const userId = (
        await client.query(
          `insert into users (organization_id, email, name, role, status, team_id, permission_profile_id)
           values ($1, 'export@roundtrip.test', 'Usuário Export', 'org_admin', 'ativo', $2, $3) returning id`,
          [organizationId, teamId, profileId],
        )
      ).rows[0].id as string;

      await client.query("update teams set manager_user_id = $1 where id = $2", [userId, teamId]);

      await client.query(
        `insert into companies (organization_id, name, owner_user_id) values ($1, 'Empresa Export', $2)`,
        [organizationId, userId],
      );
      await client.query(
        `insert into people (organization_id, name, emails, phones) values ($1, 'Pessoa Export', ARRAY['pessoa@export.test'], ARRAY['+5511999999999'])`,
        [organizationId],
      );
      await client.query(
        `insert into data_retention_policies (organization_id, data_type, retention_days, enabled) values ($1, 'audit_log', 365, true)`,
        [organizationId],
      );

      // D-AUTOMACOES (migrations 0113/0114/0117), achado da continuação da Fase 4
      // (10/11/2026, contrato f4-cmcrm-fix3): `automation_rules`/`automation_runs` faltavam em
      // `TABLE_ORDER` do importador, e uma regra de `chamar_webhook` carrega
      // `action_payload.secretEncrypted`, que a exportação troca pelo marcador de
      // redação antes do arquivo sair (`redactAutomationRuleRow`). O ciphertext aqui é só um
      // texto de teste — o round-trip não decifra nada, só prova que o importador nunca religa
      // o marcador como se fosse o segredo.
      automationRuleId = (
        await client.query(
          `insert into automation_rules
             (organization_id, name, entity_type, trigger_type, action_type, action_payload, enabled)
           values ($1, 'Avisa ERP por webhook', 'company', 'registro_criado', 'chamar_webhook',
             $2::jsonb, true)
           returning id`,
          [
            organizationId,
            JSON.stringify({
              url: "https://erp.exemplo.com/webhooks/cmcrm",
              secretEncrypted: "ciphertext-de-teste-nao-decifravel",
            }),
          ],
        )
      ).rows[0].id as string;

      await client.query(
        `insert into automation_runs
           (organization_id, rule_id, entity_type, entity_id, trigger_event, idempotency_key, status)
         values ($1, $2, 'company', $3, 'registro_criado', 'export-roundtrip-run-1', 'concluido')`,
        [organizationId, automationRuleId, organizationId],
      );

      // Porte L1: certame fundido, dúvida já decidida, vínculo com lead, Radar e caixa.
      const lead = (
        await client.query(
          "insert into leads (organization_id, origin) values ($1, 'site') returning id",
          [organizationId],
        )
      ).rows[0].id as string;
      const certame = async (numero: string): Promise<string> =>
        (
          await client.query(
            `insert into bids (organization_id, agency_name, process, number, year)
             values ($1, 'Prefeitura de Teste', '10/2026', $2, 2026) returning id`,
            [organizationId, numero],
          )
        ).rows[0].id as string;
      const bid = await certame("001");
      const outro = await certame("002");
      await client.query("update bid_doubts set state = 'mesma', decided_at = now()");
      await client.query("update bids set merged_into = $1 where id = $2", [bid, outro]);
      await client.query(
        "insert into bid_origins (organization_id, bid_id, source, external_ref) values ($1, $2, 'pncp', 'x-1')",
        [organizationId, bid],
      );
      await client.query(
        "insert into bid_leads (organization_id, bid_id, lead_id) values ($1, $2, $3)",
        [organizationId, bid, lead],
      );
      await client.query(
        `insert into radar_entries (organization_id, bid_id, control, notice, evidence, fingerprint,
           classification, profile_revision) values ($1, $2, 'c-1', '{}', '{}', 'f', 'radar', 1)`,
        [organizationId, bid],
      );

      // Conversa de negócio e mensagem de fornecedor em claro: a importação cifra as duas (rev5).
      const um = async (texto: string, valores: unknown[]) =>
        (await client.query(texto, valores)).rows[0].id as string;
      const empresa = await um("select id from companies where organization_id = $1", [
        organizationId,
      ]);
      const funil = await um(
        "insert into pipelines (organization_id, name, is_default) values ($1, 'F', true) returning id",
        [organizationId],
      );
      const etapa = await um(
        `insert into stages (organization_id, pipeline_id, key, name, stage_order, type)
         values ($1, $2, 'negociacao', 'N', 1, 'aberta') returning id`,
        [organizationId, funil],
      );
      const negocio = await um(
        `insert into opportunities (organization_id, name, company_id, pipeline_id, stage_id, value)
         values ($1, 'N', $2, $3, $4, 1) returning id`,
        [organizationId, empresa, funil, etapa],
      );
      const conversa = await um(
        `insert into opportunity_message_threads (organization_id, opportunity_id)
         values ($1, $2) returning id`,
        [organizationId, negocio],
      );
      await client.query(
        `insert into opportunity_messages (organization_id, thread_id, opportunity_id, sender_side,
           sender_display_name, body) values ($1, $2, $3, 'comercial', 'V', 'mensagem de ida e volta')`,
        [organizationId, conversa, negocio],
      );
      await client.query(
        `insert into supplier_events (organization_id, bid_id, dedupe, fingerprint, proposal)
         values ($1, $2, 'd', 'f', '{"kind":"convite","body":"corpo de ida e volta"}')`,
        [organizationId, bid],
      );
    } finally {
      await client.end();
    }
  }, 120_000);

  afterAll(async () => {
    rmSync(exportFilePath, { force: true });
    await dropDatabase(sourceDbName);
    await dropDatabase(targetDbName);
    await dropDatabase(legacyTargetDbName);
  });

  it("exporta com checksum verificável e reimporta em um banco vazio preservando todos os vínculos", async () => {
    const sourceDb = createDb(createPool(urlFor(sourceDbName), 1));
    let file;
    try {
      file = await exportarTenant(sourceDb, { organizationId });
    } finally {
      await sourceDb.destroy();
    }

    expect(file.manifest.format).toBe("cmcrm-tenant-export");
    expect(file.manifest.organizationId).toBe(organizationId);
    expect(file.manifest.rowCounts.users).toBe(1);
    expect(file.manifest.rowCounts.companies).toBe(1);
    expect(file.manifest.rowCounts.people).toBe(1);
    expect(file.manifest.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
    // Credencial de integração nunca entra no arquivo (ver `tenant-export.ts`).
    expect(Object.keys(file.data)).not.toContain("integration_connections");

    writeFileSync(exportFilePath, JSON.stringify(file), "utf-8");

    // Binário resolvido pelo PATH de propósito: é o mesmo `pnpm` que roda esta suíte, num
    // ambiente de desenvolvimento/CI controlado, e o comando é uma constante deste arquivo.
    const output = execFileSync(
      // eslint-disable-next-line sonarjs/no-os-command-from-path
      "pnpm",
      [
        "exec",
        "tsx",
        "scripts/import-tenant-export.ts",
        exportFilePath,
        `--database-url=${urlFor(targetDbName)}`,
      ],
      { cwd: dbPackageDir, encoding: "utf-8", env: { ...process.env } },
    );
    expect(output).toContain("arquivo íntegro");
    expect(output).toContain("concluído");

    // O banco destino tem exatamente o mesmo conteúdo, com os vínculos religados.
    const target = new Client({ connectionString: urlFor(targetDbName) });
    await target.connect();
    try {
      const user = await target.query(
        `select u.email, u.status, t.name as team_name, p.slug as profile_slug, t.manager_user_id
           from users u
           left join teams t on t.id = u.team_id
           left join permission_profiles p on p.id = u.permission_profile_id
          where u.organization_id = $1`,
        [organizationId],
      );
      expect(user.rows).toHaveLength(1);
      expect(user.rows[0].email).toBe("export@roundtrip.test");
      expect(user.rows[0].team_name).toBe("Equipe Export");
      expect(user.rows[0].profile_slug).toBe("executivo-comercial");
      // O `data_scope` de cada perfil sobrevive à ida e volta (o personalizado continua `own`).
      const scopes = await target.query(
        "select slug, data_scope from permission_profiles where organization_id = $1 order by slug",
        [organizationId],
      );
      expect(scopes.rows).toEqual([
        { slug: "executivo-comercial", data_scope: "legacy" },
        { slug: "perfil-novo", data_scope: "own" },
      ]);
      // `teams.manager_user_id` aponta de volta para o usuário — o ciclo sobreviveu à ida e volta.
      expect(user.rows[0].manager_user_id).toBeTruthy();

      for (const table of [
        "companies",
        "people",
        "data_retention_policies",
        "automation_rules",
        "automation_runs",
        "bids",
        "bid_origins",
        "bid_leads",
        "bid_doubts",
        "radar_entries",
      ]) {
        // eslint-disable-next-line sonarjs/sql-queries
        const count = await target.query(
          `select count(*)::int as total from ${table} where organization_id = $1`,
          [organizationId],
        );
        expect(count.rows[0].total).toBe(file.manifest.rowCounts[table]);
      }

      // A prova central do achado novo (contrato f4-cmcrm-fix3): o importador não religa o
      // marcador de redação como se fosse o ciphertext — a regra volta sem o segredo e
      // DESATIVADA, nunca "ativa" com um valor que nunca vai decifrar.
      const rule = await target.query(
        "select action_payload, enabled from automation_rules where id = $1",
        [automationRuleId],
      );
      expect(rule.rows).toHaveLength(1);
      const importedPayload = rule.rows[0].action_payload as Record<string, unknown>;
      expect(importedPayload).not.toHaveProperty("secretEncrypted");

      const [mensagem] = (
        await target.query("select id, body, cifra_chave from opportunity_messages")
      ).rows;
      expect(mensagem.cifra_chave).toBeTruthy();
      expect(
        decifrarTexto(
          organizationId,
          "opportunity_messages.body",
          mensagem.id,
          mensagem.body,
          mensagem.cifra_chave,
        ),
      ).toBe("mensagem de ida e volta");
      const [evento] = (await target.query("select id, proposal from supplier_events")).rows;
      expect(
        decifrarTexto(
          organizationId,
          "supplier_events.body",
          evento.id,
          evento.proposal.body,
          evento.proposal.bodyKey,
        ),
      ).toBe("corpo de ida e volta");
      expect(importedPayload.url).toBe("https://erp.exemplo.com/webhooks/cmcrm");
      expect(rule.rows[0].enabled).toBe(false);
    } finally {
      await target.end();
    }
  }, 180_000);

  it("export anterior à 0122 (sem data_scope) volta legacy: nenhum perfil vira own por omissão", async () => {
    const antigo = JSON.parse(await fs.readFile(exportFilePath, "utf-8"));
    for (const row of antigo.data.permission_profiles) delete row.data_scope;
    antigo.manifest.checksumSha256 = createHash("sha256")
      .update(canonicalizeExportData(antigo.data))
      .digest("hex");
    const antigoPath = `${exportFilePath}.antigo.json`;
    writeFileSync(antigoPath, JSON.stringify(antigo), "utf-8");
    await createFreshDatabase(legacyTargetDbName);

    try {
      execFileSync(
        // eslint-disable-next-line sonarjs/no-os-command-from-path
        "pnpm",
        [
          "exec",
          "tsx",
          "scripts/import-tenant-export.ts",
          antigoPath,
          `--database-url=${urlFor(legacyTargetDbName)}`,
        ],
        { cwd: dbPackageDir, encoding: "utf-8", env: { ...process.env } },
      );
      const target = new Client({ connectionString: urlFor(legacyTargetDbName) });
      await target.connect();
      try {
        const scopes = await target.query(
          "select slug, data_scope from permission_profiles where organization_id = $1 order by slug",
          [organizationId],
        );
        expect(scopes.rows).toEqual([
          { slug: "executivo-comercial", data_scope: "legacy" },
          { slug: "perfil-novo", data_scope: "legacy" },
        ]);
      } finally {
        await target.end();
      }
    } finally {
      rmSync(antigoPath, { force: true });
    }
  }, 180_000);

  it("recusa um arquivo adulterado (checksum não confere)", async () => {
    const tampered = JSON.parse(await fs.readFile(exportFilePath, "utf-8"));
    tampered.data.companies[0].name = "Empresa Adulterada";
    const tamperedPath = `${exportFilePath}.tampered.json`;
    writeFileSync(tamperedPath, JSON.stringify(tampered), "utf-8");

    try {
      expect(() =>
        execFileSync(
          // eslint-disable-next-line sonarjs/no-os-command-from-path
          "pnpm",
          [
            "exec",
            "tsx",
            "scripts/import-tenant-export.ts",
            tamperedPath,
            `--database-url=${urlFor(targetDbName)}`,
          ],
          { cwd: dbPackageDir, encoding: "utf-8", stdio: "pipe" },
        ),
      ).toThrow();
    } finally {
      rmSync(tamperedPath, { force: true });
    }
  }, 120_000);
});
