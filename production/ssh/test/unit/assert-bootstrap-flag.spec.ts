import { describe, expect, it } from "vitest";
import { assertBootstrapFlagSafe } from "../../src/config/assert-bootstrap-flag.js";

describe("assertBootstrapFlagSafe — recusa na subida", () => {
  it("true + production: recusa, com mensagem que nomeia a chave e o ambiente", () => {
    expect(() =>
      assertBootstrapFlagSafe({
        NODE_ENV: "production",
        ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE: "true",
      }),
    ).toThrow(/ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE.*NODE_ENV=production/);
  });

  it("true + development: sobe e devolve a configuração intacta", () => {
    const cfg = { NODE_ENV: "development", ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE: "true" };
    expect(assertBootstrapFlagSafe(cfg)).toBe(cfg);
  });

  it("true + NODE_ENV ausente ou test: sobe", () => {
    expect(() =>
      assertBootstrapFlagSafe({ ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE: "true" }),
    ).not.toThrow();
    expect(() =>
      assertBootstrapFlagSafe({ NODE_ENV: "test", ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE: "true" }),
    ).not.toThrow();
  });

  it("flag ausente + production: sobe", () => {
    expect(() => assertBootstrapFlagSafe({ NODE_ENV: "production" })).not.toThrow();
  });

  it("flag false (ou outro valor) + production: sobe, o single-shot segue valendo", () => {
    for (const v of ["false", "", "1", "TRUE"]) {
      expect(() =>
        assertBootstrapFlagSafe({
          NODE_ENV: "production",
          ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE: v,
        }),
      ).not.toThrow();
    }
  });
});
