import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { CompaniesController } from "../../src/modules/companies/companies.controller.js";
import { CnpjLookupRateLimitGuard } from "../../src/modules/cnpj-enrichment/cnpj-lookup-rate-limit.guard.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";

/** Piloto cloudflare (15/12/2026): POST /companies/cnpj-analysis tem teto próprio, depois da autenticação. */
describe("POST /companies/cnpj-analysis", () => {
  it("autentica e só então limita (ordem dos guards)", () => {
    const guards = Reflect.getMetadata("__guards__", CompaniesController.prototype.analyzeCnpj);
    expect(guards).toEqual([JwtAuthGuard, CnpjLookupRateLimitGuard]);
  });
});
