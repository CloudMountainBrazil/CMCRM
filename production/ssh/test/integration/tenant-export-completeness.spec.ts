import { describe, expect, it } from "vitest";
import {
  EXCLUDED_TABLES_REASON,
  EXPORTED_TABLES,
} from "../../src/modules/privacy/tenant-export.js";
import { closeTestDbConnections, getMigratorDb } from "../helpers/test-db.js";

/**
 * Fase 3 do plano de produção (doc 14) — **guarda de completude da exportação de tenant**.
 *
 * Este teste existe por causa de uma lacuna real, encontrada na autorrevisão desta fase: as
 * migrations 0041/0042/0043 criaram quatro tabelas de configuração por organização
 * (`organization_holidays`, `approval_tiers`, `taxonomy_terms`, `notification_templates`) e
 * **nenhuma delas entrou em `EXPORTED_TABLES`**. Não havia nada que reclamasse. O sintoma só
 * apareceria num restore: um tenant reimportado sem `approval_tiers` cai exatamente no estado que a
 * Fase 3 corrigiu — teto de auto-aprovação 0 e nenhuma alçada decidível.
 *
 * A regra que este teste impõe é simples e não deixa saída: **toda tabela com `organization_id` está
 * exportada OU está explicitamente excluída com um motivo escrito.** Uma tabela nova em qualquer
 * fase futura falha aqui até alguém decidir, de propósito, em qual das duas listas ela entra.
 *
 * Consulta o `information_schema` do banco de teste real em vez de uma lista mantida à mão —
 * porque uma segunda lista à mão teria exatamente o mesmo problema que este teste resolve.
 */
describe("exportação do tenant: completude (Fase 3)", () => {
  it("toda tabela com organization_id está exportada ou explicitamente excluída", async () => {
    const db = getMigratorDb();

    const rows = await db
      .selectFrom("information_schema.columns" as never)
      .select(["table_name" as never])
      .where("table_schema" as never, "=", "public")
      .where("column_name" as never, "=", "organization_id")
      .execute();

    const tenantTables = [
      ...new Set((rows as unknown as { table_name: string }[]).map((row) => row.table_name)),
    ].sort();

    // `organizations` não tem `organization_id` (ela É a organização), então entra à mão.
    expect(EXPORTED_TABLES).toContain("organizations");

    const exported = new Set<string>(EXPORTED_TABLES);
    const excluded = new Set(Object.keys(EXCLUDED_TABLES_REASON));

    const unclassified = tenantTables.filter(
      (table) => !exported.has(table) && !excluded.has(table),
    );

    expect(
      unclassified,
      `Tabelas de tenant que não estão nem em EXPORTED_TABLES nem em EXCLUDED_TABLES_REASON: ` +
        `${unclassified.join(", ")}. Decida: exportar (é configuração ou dado do cliente) ou ` +
        `excluir com motivo escrito (carrega credencial, é derivado, ou é dado da instalação).`,
    ).toEqual([]);

    await closeTestDbConnections();
  });

  it("nenhuma tabela está nas duas listas ao mesmo tempo", async () => {
    const contradictory = EXPORTED_TABLES.filter((table) => table in EXCLUDED_TABLES_REASON);
    expect(
      contradictory,
      `Tabelas simultaneamente exportadas e excluídas: ${contradictory.join(", ")}`,
    ).toEqual([]);
  });

  it("as tabelas que carregam credencial cifrada estão EXCLUÍDAS, não exportadas", () => {
    /**
     * Regressão explícita: um ciphertext dentro do arquivo de export sai do perímetro da aplicação
     * cifrado com a chave GLOBAL da instalação, reutilizada por todos os tenants. Foi o achado da
     * revisão de segurança da Fase 1 e vale igual para as tabelas de credencial da Fase 3.
     */
    // `ai_credentials` saiu desta lista na Fase 4 (D11/D17, migration 0072): não existe mais
    // como tabela, então não pode mais figurar num teste que verifica que uma tabela real está
    // excluída — o próprio primeiro teste deste arquivo (varredura de information_schema) já
    // garante que nenhuma tabela de tenant fica sem classificação.
    for (const table of [
      "integration_settings",
      "integration_connections",
      "integration_custom_email_connections",
      "integration_calendar_connections",
    ]) {
      expect(EXPORTED_TABLES, `${table} NÃO pode ser exportada`).not.toContain(table);
      expect(EXCLUDED_TABLES_REASON, `${table} precisa de um motivo escrito`).toHaveProperty(table);
    }
  });
});
