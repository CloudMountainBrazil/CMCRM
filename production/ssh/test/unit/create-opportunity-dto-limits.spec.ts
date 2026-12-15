import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateOpportunityDto } from "../../src/modules/opportunities/dto/create-opportunity.dto.js";

/** Piloto cloudflare (15/12/2026): limites do DTO de oportunidade. */
const base = { name: "Op", companyId: "6f1c1c64-0c6e-4f3e-9f0a-5d3b8a8f7b11" };
const campos = async (extra: Record<string, unknown>) =>
  (await validate(plainToInstance(CreateOpportunityDto, { ...base, ...extra }))).map(
    (e) => e.property,
  );

describe("CreateOpportunityDto — limites", () => {
  it("probabilidade 0..100 inteira passa", async () => {
    for (const p of [0, 35, 100]) expect(await campos({ probability: p })).toEqual([]);
  });
  it.each([-1, 101, 250, 12.5])("probabilidade %s é recusada", async (p) => {
    expect(await campos({ probability: p })).toContain("probability");
  });
  it("texto e lista acima do teto são recusados", async () => {
    expect(await campos({ name: "x".repeat(501) })).toContain("name");
    expect(await campos({ nextAction: "x".repeat(2001) })).toContain("nextAction");
    expect(await campos({ risks: Array(101).fill("r") })).toContain("risks");
    expect(await campos({ risks: ["x".repeat(1001)] })).toContain("risks");
  });
});
