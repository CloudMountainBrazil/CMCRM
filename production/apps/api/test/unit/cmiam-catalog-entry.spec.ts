import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeEntryVersion,
  jcs,
  permissionProfileEntry,
  teamEntry,
} from "../../src/modules/cmiam-integration/cmiam-catalog-entry.js";

const sha = (s: string) => `sha256:${createHash("sha256").update(s).digest("hex")}`;

describe("entry_version (regra única 5 do plano F4)", () => {
  it("JCS: chaves em ordem, sem espaço, null e boolean preservados, undefined omitido", () => {
    expect(jcs({ b: 1, a: [true, null, "x"], c: undefined })).toBe('{"a":[true,null,"x"],"b":1}');
    expect(jcs({ é: 1, z: 2, A: 3 })).toBe('{"A":3,"z":2,"é":1}');
  });

  it("tira entry_version, assigned_count e approval_ref_count e ordena capabilities e permissions", () => {
    const entry = {
      name: "X",
      capabilities: ["z.b", "a.c"],
      permissions: ["q", "b"],
      assigned_count: 9,
      approval_ref_count: 4,
      entry_version: "sha256:velha",
    };
    expect(computeEntryVersion(entry)).toBe(
      sha('{"capabilities":["a.c","z.b"],"name":"X","permissions":["b","q"]}'),
    );
    expect(computeEntryVersion({ ...entry, assigned_count: 0 })).toBe(computeEntryVersion(entry));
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
    const v = computeEntryVersion(permissionProfileEntry(base));
    expect(computeEntryVersion(permissionProfileEntry({ ...base, capabilities: ["a", "b"] }))).toBe(
      v,
    );
    expect(computeEntryVersion(permissionProfileEntry({ ...base, name: "N2" }))).not.toBe(v);
    expect(computeEntryVersion(permissionProfileEntry({ ...base, capabilities: ["a"] }))).not.toBe(
      v,
    );
    const t = { id: "t1", name: "T", is_active: true, manager_user_id: "u1" };
    expect(computeEntryVersion(teamEntry({ ...t, manager_user_id: "u2" }))).not.toBe(
      computeEntryVersion(teamEntry(t)),
    );
  });
});
