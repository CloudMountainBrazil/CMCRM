import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateOpportunityDto } from "../../src/modules/opportunities/dto/create-opportunity.dto.js";

/**
 * CMCRM-014 (QA E2E 08/11/2026) + D-LEGADO (dono, 08/11/2026): `origin` deixou de ser texto
 * livre — "Indicacao" e "Indicação" eram duas chaves distintas na pizza de origem do Meu Dia
 * e na distribuição de Relatórios (mesmo `GROUP BY origin`, grafias diferentes). A escrita só
 * aceita os slugs de `OPPORTUNITY_ORIGINS` agora; a CONSOLIDAÇÃO dos dados já existentes é a
 * migration 0103 (prova em `packages/db/test/migrations-roundtrip.spec.ts`).
 *
 * `"presales"` entrou na lista junto (achado QA F2, 08/11/2026, U-INT-06-cmcrm/f2-cmcrm2-f):
 * é o default que a integração do PreSales grava quando não manda `origin` explícito
 * (`validarCriacaoDeOportunidade`); prova do caminho real em
 * `apps/api/test/integration/presales-inbound-create-opportunity.spec.ts`.
 */
describe("CreateOpportunityDto.origin — lista fechada (CMCRM-014/U-CRMA-14)", () => {
  it.each([
    ["whatsapp", true],
    ["formulario", true],
    ["email", true],
    ["evento", true],
    ["indicacao", true],
    ["importacao", true],
    ["api", true],
    ["integracao", true],
    ["manual", true],
    ["lead-convertido", true],
    ["presales", true],
    ["Indicação", false],
    ["INDICACAO", false],
    ["outro-qualquer", false],
    ["", false],
  ])("origin=%j é aceito=%s", async (origin, esperado) => {
    const dto = plainToInstance(CreateOpportunityDto, {
      name: "Oportunidade teste",
      companyId: "00000000-0000-0000-0000-000000000000",
      origin,
    });
    const errors = await validate(dto);
    const temErroDeOrigem = errors.some((e) => e.property === "origin");
    expect(!temErroDeOrigem).toBe(esperado);
  });

  it("continua opcional — omitir origin não gera erro", async () => {
    const dto = plainToInstance(CreateOpportunityDto, {
      name: "Oportunidade teste",
      companyId: "00000000-0000-0000-0000-000000000000",
    });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === "origin")).toBe(false);
  });
});
