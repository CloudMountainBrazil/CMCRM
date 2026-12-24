import { describe, expect, it } from "vitest";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";

/** O cartão "N empresas" e o subtítulo "N registros" contam o mesmo: sem as arquivadas. */
describe("contagem da carteira de empresas", () => {
  it("não conta empresa arquivada", async () => {
    const consultas: string[] = [];
    const db = new Kysely({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (k) => new PostgresIntrospector(k),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      log: (e) => {
        consultas.push(e.query.sql);
      },
    });
    const servico = Object.assign(Object.create(CompaniesService.prototype), { db });
    await servico.countPortfolio({ organizationId: "00000000-0000-0000-0000-000000000000" });
    const contagem = consultas.find((sql) => sql.includes("from companies"));
    expect(contagem).toContain("companies.archived_at is null");
  });
});
