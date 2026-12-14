import { describe, expect, it } from "vitest";
import { oportunidadeParaGanhar, rotaDoAviso } from "./rotaDoAviso.js";

describe("CRM-VIDEO2 D3: rota do aviso do sino", () => {
  it("põe o /app nas rotas que o servidor gravou sem ele", () => {
    expect(rotaDoAviso("/opportunities/e2f9?tab=propostas")).toBe(
      "/app/opportunities/e2f9?tab=propostas",
    );
    expect(rotaDoAviso("/opportunities/sem-dono")).toBe("/app/opportunities/sem-dono");
    expect(rotaDoAviso("/admin/users")).toBe("/app/admin/users");
  });
  it("não mexe no que já está certo", () => {
    expect(rotaDoAviso("/app/approvals")).toBe("/app/approvals");
    expect(rotaDoAviso("/app")).toBe("/app");
    expect(rotaDoAviso("/login")).toBe("/login");
  });
});

describe("oportunidadeParaGanhar (CMPCP item 3)", () => {
  it("reconhece o aviso de aceite e devolve a oportunidade", () => {
    expect(oportunidadeParaGanhar("/app/opportunities/o1?ganhar=1")).toBe("o1");
    expect(oportunidadeParaGanhar("/opportunities/o1?ganhar=1")).toBe("o1");
  });
  it("ignora os demais avisos", () => {
    expect(oportunidadeParaGanhar("/app/opportunities/o1")).toBeNull();
    expect(oportunidadeParaGanhar("/app/opportunities/o1?tab=propostas")).toBeNull();
    expect(oportunidadeParaGanhar("/app/today?ganhar=1")).toBeNull();
  });
});
