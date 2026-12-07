import { describe, expect, it } from "vitest";
import type { ShellUser } from "../../shell/useSession.js";
import {
  EXIGENCIA_POR_SECAO,
  gruposVisiveis,
  podeVerSecao,
  primeiraRotaDeAdministracao,
  secaoDoCaminho,
} from "./acesso.js";
import { GRUPOS, type AdminSection } from "./grupos.js";

function usuario(extra: Partial<ShellUser>): ShellUser {
  return {
    id: "u",
    name: "Pessoa",
    email: "pessoa@empresa.com",
    role: "member",
    phone: null,
    jobTitle: null,
    capabilities: [],
    ...extra,
  };
}

const TODAS = GRUPOS.flatMap((g) => g.pages.map((p) => p.section));

/** CRM-F (G-01) — a Administração por perfil: a regra de cada seção é a do guard da API. */
describe("acesso à Administração por perfil", () => {
  it("toda seção dos grupos tem exigência (nenhuma fica aberta por esquecimento)", () => {
    for (const secao of TODAS) expect(EXIGENCIA_POR_SECAO[secao as AdminSection]).toBeDefined();
  });

  it.each([
    ["Visualizador", usuario({ profileSlug: "visualizador", capabilities: ["reports.view"] })],
    [
      "Executivo",
      usuario({ profileSlug: "executivo-comercial", capabilities: ["business.write"] }),
    ],
    ["Diretor", usuario({ profileSlug: "diretor-comercial", capabilities: ["reports.view"] })],
    ["sem sessão", null],
  ])("%s: nenhuma seção, nenhum grupo, sem item no menu", (_nome, user) => {
    for (const secao of TODAS) expect(podeVerSecao(user, secao)).toBe(false);
    expect(gruposVisiveis(user)).toEqual([]);
    expect(primeiraRotaDeAdministracao(user)).toBeNull();
  });

  it("Gestor com ai.governance vê SÓ as páginas de IA", () => {
    const gestor = usuario({ profileSlug: "gestor-comercial", capabilities: ["ai.governance"] });
    const visiveis = gruposVisiveis(gestor).flatMap((g) => g.pages.map((p) => p.section));
    expect(visiveis.length).toBeGreaterThan(0);
    for (const secao of visiveis) {
      expect(EXIGENCIA_POR_SECAO[secao]).toEqual({ tipo: "capacidade", chave: "ai.governance" });
    }
    expect(podeVerSecao(gestor, "usuarios")).toBe(false);
    expect(primeiraRotaDeAdministracao(gestor)).toBe("/app/admin/ai/skills");
  });

  it("org_admin vê tudo", () => {
    const admin = usuario({ role: "org_admin" });
    for (const secao of TODAS) expect(podeVerSecao(admin, secao)).toBe(true);
    expect(primeiraRotaDeAdministracao(admin)).toBe("/app/admin/system-health");
  });

  it("todo caminho dos grupos resolve para a própria seção; caminho desconhecido é o mais estrito", () => {
    for (const grupo of GRUPOS)
      for (const pagina of grupo.pages) expect(secaoDoCaminho(pagina.path)).toBe(pagina.section);
    expect(secaoDoCaminho("/app/admin/teams")).toBe("usuarios");
    expect(secaoDoCaminho("/app/admin/users/")).toBe("usuarios");
    expect(EXIGENCIA_POR_SECAO[secaoDoCaminho("/app/admin/rota-nova")]).toEqual({
      tipo: "org_admin",
    });
  });
});
