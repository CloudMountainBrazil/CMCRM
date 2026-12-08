import { describe, expect, it } from "vitest";
import { rotaDoAviso } from "./rotaDoAviso.js";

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
