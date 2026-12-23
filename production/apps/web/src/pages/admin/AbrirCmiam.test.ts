import { describe, expect, it } from "vitest";
import { paginaDoCmiam } from "./AbrirCmiam.js";

const GERAL = "https://iam.exemplo.test/admin?look=cmcrm";

describe("paginaDoCmiam", () => {
  it("monta o endereço da página certa a partir da entrada geral", () => {
    expect(paginaDoCmiam(GERAL, "pessoas")).toBe(
      "https://iam.exemplo.test/admin/pessoas?look=cmcrm",
    );
    expect(paginaDoCmiam(GERAL, "pessoas", "abc-123")).toBe(
      "https://iam.exemplo.test/admin/pessoas/abc-123?look=cmcrm",
    );
    expect(paginaDoCmiam(GERAL, "perfis")).toBe(
      "https://iam.exemplo.test/admin/perfis?look=cmcrm&produto=cmcrm",
    );
    expect(paginaDoCmiam(GERAL, "equipes")).toBe(
      "https://iam.exemplo.test/admin/equipes?look=cmcrm&produto=cmcrm",
    );
    expect(paginaDoCmiam(GERAL, "geral")).toBe(GERAL);
  });
});
