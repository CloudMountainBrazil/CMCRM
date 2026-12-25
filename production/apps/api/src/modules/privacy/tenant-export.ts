/** O contrato e a escrita do arquivo moram em `db`: a API e o worker usam o mesmo. */
export {
  EXPORTED_TABLES,
  EXCLUDED_COLUMNS,
  EXCLUDED_TABLES_REASON,
  TENANT_EXPORT_FORMAT,
  TENANT_EXPORT_VERSION,
  canonicalizeExportData,
  escreverExportacao,
  redactAuditLogRow,
  redactAutomationRuleRow,
} from "db";
export type { ExportedTable, TenantExportFile, TenantExportManifest } from "db";
