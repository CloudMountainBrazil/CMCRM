import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";
import { CreateProposalDto } from "../../src/modules/proposals/dto/create-proposal.dto.js";

/** Piloto cloudflare (15/12/2026): moeda inválida vira 400 na borda, não RangeError depois de gravar. */
const base = { opportunityId: "6f1c1c64-0c6e-4f3e-9f0a-5d3b8a8f7b11", items: [] };
async function erros(currency?: string) {
  const dto = plainToInstance(CreateProposalDto, { ...base, ...(currency ? { currency } : {}) });
  return (await validate(dto)).filter((e) => e.property === "currency");
}

describe("CreateProposalDto.currency", () => {
  it.each(["BRL", "USD", "EUR"])("aceita %s", async (c) => {
    expect(await erros(c)).toHaveLength(0);
  });
  it("omitida: aceita (padrão BRL no serviço)", async () => {
    expect(await erros()).toHaveLength(0);
  });
  it.each(["XX", "REAIS", "R$", "ZZZ", "b1"])("recusa %s", async (c) => {
    expect(await erros(c)).toHaveLength(1);
  });
});
