import { computeEntryVersion as sdkComputeEntryVersion, vectors } from "@cmiam/product-sdk";
import { describe, expect, it } from "vitest";
import {
  catalogHash,
  computeEntryVersion,
  permissionProfileEntry,
  permissionProfileEntryVersion,
  teamEntry,
  teamEntryVersion,
} from "../../src/modules/cmiam-integration/cmiam-catalog-entry.js";

type Entry = Record<string, unknown>;
const v = vectors.entryVersion as unknown as {
  cases: Array<{ id: string; entry: Entry; jcs: string; entry_version: string }>;
  same_as_perfil_cmcrm: Array<{ id: string; entry: Entry }>;
  differs_from_perfil_cmcrm: Array<{ id: string; entry: Entry }>;
};
const byId = (id: string) => {
  const c = v.cases.find((x) => x.id === id);
  if (!c) throw new Error(`vetor ${id} ausente`);
  return c;
};

describe("entry_version: a função é a do SDK (regra única 5 do plano F4)", () => {
  it("o produto não tem função própria: o que o catálogo exporta é a do SDK", () => {
    expect(computeEntryVersion).toBe(sdkComputeEntryVersion);
  });

  it.each(v.cases.map((c) => [c.id, c] as const))(
    "vetor %s dá o entry_version esperado",
    (_id, c) => {
      expect(computeEntryVersion(c.entry)).toBe(c.entry_version);
    },
  );

  it("vetores 'mesma versão' e 'versão diferente' do perfil_cmcrm", () => {
    const base = byId("perfil_cmcrm").entry_version;
    for (const c of v.same_as_perfil_cmcrm) expect(computeEntryVersion(c.entry), c.id).toBe(base);
    for (const c of v.differs_from_perfil_cmcrm) {
      expect(computeEntryVersion(c.entry), c.id).not.toBe(base);
    }
  });

  it("vetores inválidos são recusados, não viram hash", () => {
    expect(() => computeEntryVersion({ name: "\ud800" })).toThrow();
    expect(() => computeEntryVersion({ capabilities: "reports.view" })).toThrow();
    expect(() => computeEntryVersion({ amount: Number.POSITIVE_INFINITY })).toThrow();
  });

  it("a entrada que o CMCRM monta a partir das linhas dá a versão do vetor (R04, R05 e R10 usam esta)", () => {
    const profile = byId("perfil_cmcrm").entry;
    expect(
      permissionProfileEntryVersion({
        id: profile["catalog_id"] as string,
        slug: profile["slug"] as string,
        name: profile["name"] as string,
        job_role: profile["job_title"] as string | null,
        is_system: profile["is_system"] as boolean,
        data_scope: profile["data_scope"] as string,
        capabilities: ["reports.view", "business.write"],
      }),
    ).toBe(byId("perfil_cmcrm").entry_version);

    const team = byId("equipe_cmcrm").entry;
    expect(
      teamEntryVersion({
        id: team["catalog_id"] as string,
        name: team["name"] as string,
        is_active: team["is_active"] as boolean,
        manager_user_id: team["manager_local_user_id"] as string | null,
      }),
    ).toBe(byId("equipe_cmcrm").entry_version);
  });

  it("qualquer mudança de conteúdo muda a versão; a ordem das capabilities não", () => {
    const base = {
      id: "p1",
      slug: "s",
      name: "N",
      job_role: null,
      is_system: false,
      data_scope: "own",
      capabilities: ["b", "a"],
    };
    const ver = permissionProfileEntryVersion(base);
    expect(permissionProfileEntryVersion({ ...base, capabilities: ["a", "b"] })).toBe(ver);
    expect(permissionProfileEntryVersion({ ...base, name: "N2" })).not.toBe(ver);
    expect(permissionProfileEntryVersion({ ...base, capabilities: ["a"] })).not.toBe(ver);
    expect(permissionProfileEntryVersion({ ...base, data_scope: "legacy" })).not.toBe(ver);
    const t = { id: "t1", name: "T", is_active: true, manager_user_id: "u1" };
    expect(teamEntryVersion({ ...t, manager_user_id: "u2" })).not.toBe(teamEntryVersion(t));
    expect(Object.keys(teamEntry(t))).not.toContain("assigned_count");
    expect(Object.keys(permissionProfileEntry(base))).not.toContain("entry_version");
  });

  it("catalog_hash muda com a entrada e com a capacidade, e não com a ordem de leitura", () => {
    const caps = [
      { key: "a", label: "A", category: "c", risk_class: "normal", available: true },
      { key: "b", label: "B", category: "c", risk_class: "administrative", available: true },
    ] as const;
    const e1 = { kind: "team", catalog_id: "t1", entry_version: "sha256:1" };
    const e2 = { kind: "permission_profile", catalog_id: "p1", entry_version: "sha256:2" };
    const h = catalogHash(caps, [e1, e2]);
    expect(h).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(catalogHash([...caps].reverse(), [e2, e1])).toBe(h);
    expect(catalogHash(caps, [e1, { ...e2, entry_version: "sha256:3" }])).not.toBe(h);
    expect(catalogHash([{ ...caps[0], risk_class: "administrative" }, caps[1]], [e1, e2])).not.toBe(
      h,
    );
  });
});
