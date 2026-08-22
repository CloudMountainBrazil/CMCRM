import "dotenv/config";
import { writeFileSync } from "node:fs";
import { sql } from "kysely";
import { createDb, createPool } from "db";
import { DataExportService } from "../src/modules/privacy/data-export.service.js";

/**
 * Exportação de um tenant pelo lado do OPERADOR — a contraparte que faltava de
 * `packages/db/scripts/import-tenant-export.ts`.
 *
 * A rota `GET /privacy/export` já exporta, mas exige uma sessão de `org_admin` DAQUELE tenant.
 * Isso serve ao titular do dado (é o requisito de LGPD da Fase 1 do doc 14) e não serve ao
 * operador que precisa de backup ANTES de uma operação destrutiva — que é justamente quando o
 * export mais importa, e justamente quando a credencial do tenant pode não estar à mão. Este
 * script fecha esse buraco reusando o MESMO `DataExportService` da rota: nenhuma lógica de
 * exportação é reescrita aqui, então o arquivo gerado é byte a byte o da rota e o checksum
 * continua sendo verificável pelo importador.
 *
 * Uso:
 *   pnpm --filter api exec tsx scripts/export-tenant.ts <organization-id> <arquivo-de-saida.json>
 *
 * ⚠ **Roda com `APP_DATABASE_URL` (role da aplicação), nunca com `MIGRATOR_DATABASE_URL`.**
 * O `DataExportService` não filtra por `organization_id` em lugar nenhum — ele lê `select *` de
 * cada tabela e confia na RLS para recortar o tenant (decisão deliberada, documentada no próprio
 * serviço: uma condição esquecida num `where` seria vazamento silencioso, uma policy esquecida
 * quebra a leitura de forma visível). Uma role que BYPASSA RLS — superusuário, ou dona das
 * tabelas sem `force row level security` — inverte essa garantia: o `select *` traz TODAS as
 * organizações e o arquivo do tenant A sai com o dado do tenant B dentro. A trava abaixo recusa
 * rodar nesse caso, e é a razão de este script existir separado do importador (que precisa
 * exatamente da role oposta).
 */

async function main(): Promise<void> {
  const [organizationId, outputPath] = process.argv.slice(2);
  if (!organizationId || !outputPath) {
    throw new Error("uso: tsx scripts/export-tenant.ts <organization-id> <arquivo.json>");
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId)) {
    throw new Error(`organization-id não é um UUID: ${organizationId}`);
  }

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) {
    throw new Error("APP_DATABASE_URL ausente — este script roda com a role da APLICAÇÃO");
  }

  const db = createDb(createPool(connectionString, 1));
  try {
    /**
     * TRAVA: prova que a RLS realmente recorta esta conexão, em vez de confiar no nome da role.
     * Fora de qualquer `withTenant()` — sem `app.current_org_id` — a policy compara
     * `organization_id` com `current_org_id()`, que é nulo, e a leitura tem de voltar VAZIA.
     * Se voltar linha, esta conexão enxerga tudo e o export sairia contaminado.
     */
    const semContexto = await sql<{ n: number }>`select count(*)::int as n from organizations`
      .execute(db)
      .then((r) => r.rows[0]?.n ?? 0);
    if (semContexto !== 0) {
      throw new Error(
        `ABORTADO: a conexão enxerga ${semContexto} organização(ões) SEM contexto de tenant — ` +
          "esta role bypassa RLS (superusuário?) e o arquivo sairia com dado de outros tenants. " +
          "Use APP_DATABASE_URL (cmcrm_app), não MIGRATOR_DATABASE_URL.",
      );
    }

    const file = await new DataExportService(db).exportTenant({ organizationId });

    if (file.manifest.rowCounts.organizations !== 1) {
      throw new Error(
        `ABORTADO: o export trouxe ${file.manifest.rowCounts.organizations} organizações, esperado 1 — ` +
          "o id existe neste banco?",
      );
    }

    writeFileSync(outputPath, `${JSON.stringify(file, null, 2)}\n`);
    process.stdout.write(
      `${file.manifest.organizationName} (${organizationId})\n` +
        `  ${file.manifest.totalRows} linhas em ${Object.keys(file.manifest.rowCounts).length} tabelas\n` +
        `  checksum ${file.manifest.checksumSha256}\n` +
        `  → ${outputPath}\n`,
    );
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
