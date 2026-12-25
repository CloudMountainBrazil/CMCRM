import { describe, expect, it } from "vitest";
import { ehVersaoNova } from "../../src/modules/platform-operations/versao-nova.js";

const noAr = { sha: "de95ec86aaaa", construidaEm: "2026-12-24T10:00:00Z" };

describe("só oferece versão nova mais nova que a do ar", () => {
  it("recusa a publicada antes da imagem em execução (v0.6.0 de agosto)", () => {
    expect(ehVersaoNova({ codeRef: "v0.6.0", publicadaEm: "2026-08-28T00:00:00Z" }, noAr)).toBe(
      false,
    );
  });
  it("aceita a publicada depois", () => {
    expect(ehVersaoNova({ codeRef: "v0.7.0", publicadaEm: "2026-12-25T00:00:00Z" }, noAr)).toBe(
      true,
    );
  });
  it("sem data, sem referência ou sendo a própria, não oferece", () => {
    expect(ehVersaoNova({ codeRef: "v0.7.0", publicadaEm: null }, noAr)).toBe(false);
    expect(ehVersaoNova({ codeRef: null, publicadaEm: "2026-12-25T00:00:00Z" }, noAr)).toBe(false);
    expect(ehVersaoNova({ codeRef: "de95ec86", publicadaEm: "2026-12-25T00:00:00Z" }, noAr)).toBe(
      false,
    );
    expect(
      ehVersaoNova(
        { codeRef: "v0.7.0", publicadaEm: "2026-12-25T00:00:00Z" },
        { sha: undefined, construidaEm: undefined },
      ),
    ).toBe(false);
  });
});
