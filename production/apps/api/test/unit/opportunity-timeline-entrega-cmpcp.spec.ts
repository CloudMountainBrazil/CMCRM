import { describe, expect, it } from "vitest";
import { marcosDoNegocio } from "../../src/modules/opportunities/opportunity-timeline.js";

const tituloDoEnvio = (origin: string) =>
  marcosDoNegocio(
    [
      {
        id: "1",
        createdAt: "2027-01-02T14:16:53Z",
        actorName: null,
        entityTable: "proposals",
        action: "update",
        changes: {
          old: { version: 3, status: "rascunho", origin },
          new: { version: 3, status: "enviada", origin, total_value: "61202.78", currency: "BRL" },
        },
      },
    ],
    { stageName: () => null, userName: () => null },
  ).map((m) => m.title);

describe("linha do tempo: proposta que passa a 'enviada'", () => {
  it("do CMPCP foi entregue ao CRM, não enviada ao cliente", () => {
    expect(tituloDoEnvio("presales")).toEqual(["Proposta v3 entregue pelo CMPCP"]);
  });
  it("nascida no CRM segue 'enviada ao cliente'", () => {
    expect(tituloDoEnvio("crm")).toEqual(["Proposta v3 enviada ao cliente"]);
  });
});
