import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  canonicalizeExportData,
  EXCLUDED_COLUMNS,
  EXCLUDED_TABLES_REASON,
  EXPORTED_TABLES,
  redactAuditLogRow,
  redactAutomationRuleRow,
  TENANT_EXPORT_FORMAT,
  TENANT_EXPORT_VERSION,
  type TenantExportFile,
} from "./tenant-export.js";

/**
 * Exportação de dados do tenant (Fase 1 do doc 14 §2 item 5). Lê tudo dentro de UMA
 * transação sob `withTenant()`: a RLS é o que garante que o arquivo nunca contenha linha de
 * outra organização — o serviço não filtra por `organization_id` à mão em lugar nenhum, e
 * isso é deliberado (uma condição esquecida num `where` seria um vazamento; uma policy
 * esquecida quebraria a leitura inteira, de forma visível).
 *
 * Transação única também dá consistência de ponto no tempo: sem ela, uma oportunidade criada
 * no meio da exportação poderia aparecer sem a empresa dela.
 */
@Injectable()
export class DataExportService {
  private readonly logger = new Logger(DataExportService.name);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async exportTenant(tenantContext: TenantContext): Promise<TenantExportFile> {
    const startedAt = Date.now();

    const { data, organizationName } = await withTenant(this.db, tenantContext, async (trx) => {
      const collected: Record<string, Record<string, unknown>[]> = {};
      for (const table of EXPORTED_TABLES) {
        // Identificador vem de `EXPORTED_TABLES`, constante do módulo — nunca de entrada do
        // usuário. Mesma justificativa já registrada nos scripts de DDL do repo.

        const result = await sql<Record<string, unknown>>`select * from ${sql.raw(table)}`.execute(
          trx,
        );
        const excluded = EXCLUDED_COLUMNS[table] ?? [];
        const rows =
          excluded.length === 0
            ? result.rows
            : result.rows.map((row) => {
                const copy = { ...row };
                for (const column of excluded) delete copy[column];
                return copy;
              });
        // `audit_log` guarda o segredo DENTRO do jsonb `changes`, não numa coluna de topo —
        // `EXCLUDED_COLUMNS` não alcança isso. Defesa em profundidade da migration 0090.
        // `automation_rules` tem o mesmo problema em `action_payload.secretEncrypted` (achado da
        // continuação da Fase 4, 10/11/2026) — ver `redactAutomationRuleRow` em `tenant-export.ts`.
        collected[table] =
          table === "audit_log"
            ? rows.map(redactAuditLogRow)
            : table === "automation_rules"
              ? rows.map(redactAutomationRuleRow)
              : rows;
      }

      const organization = collected.organizations?.[0];
      return {
        data: collected,
        organizationName: (organization?.name as string | undefined) ?? "organização",
      };
    });

    const rowCounts: Record<string, number> = {};
    let totalRows = 0;
    for (const table of EXPORTED_TABLES) {
      rowCounts[table] = data[table]?.length ?? 0;
      totalRows += rowCounts[table];
    }

    const checksumSha256 = createHash("sha256").update(canonicalizeExportData(data)).digest("hex");

    this.logger.log(
      `exportação do tenant ${tenantContext.organizationId}: ${totalRows} linhas em ${EXPORTED_TABLES.length} tabelas (${Date.now() - startedAt}ms)`,
    );

    return {
      manifest: {
        format: TENANT_EXPORT_FORMAT,
        version: TENANT_EXPORT_VERSION,
        generatedAt: new Date().toISOString(),
        organizationId: tenantContext.organizationId,
        organizationName,
        rowCounts,
        totalRows,
        excludedTables: EXCLUDED_TABLES_REASON,
        checksumSha256,
      },
      data,
    };
  }
}
