import { describe, expect, it } from "vitest";
import { SYSTEM_PROFILE_SEEDS } from "../../src/modules/permissions/permission-profiles.service.js";

/**
 * CRM-E (S-CRM-12) — os perfis de sistema são CINCO (`docs/02-DOMINIO.md` §5-B). O seed é o que toda
 * organização criada pelo bootstrap recebe; a migration 0120 e `companies-owner-capabilities-0120.spec`
 * cobrem as capacidades de dono da conta. Aqui só o conjunto de slugs, para um sexto perfil ou a
 * saída de um deles não passar sem alguém atualizar comentário, doc e migração.
 */
describe("perfis de sistema (seed)", () => {
  it("são exatamente cinco, com os slugs que as migrations e os guards usam", () => {
    expect(SYSTEM_PROFILE_SEEDS.map((p) => p.slug).sort()).toEqual([
      "diretor-comercial",
      "executivo-comercial",
      "gestor-comercial",
      "pre-vendas",
      "visualizador",
    ]);
  });
});
