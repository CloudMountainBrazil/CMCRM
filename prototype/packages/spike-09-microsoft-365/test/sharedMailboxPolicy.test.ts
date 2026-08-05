import { describe, expect, it } from "vitest";
import { resolveMailboxScope, resolveMailboxResourcePath } from "../src/mailbox/sharedMailboxPolicy.js";

describe("resolução do modo de acesso a mailbox (doc 06 §22 'shared mailbox' — critério ausente no Spike 8)", () => {
  it("sem UPN alvo, resolve para a mailbox própria (own)", () => {
    const decision = resolveMailboxScope({ useApplicationPermissions: false });
    expect(decision.scope.mode).toBe("own");
    expect(decision.requiresApplicationAccessPolicy).toBe(false);
  });

  it("com UPN alvo e permissão delegada, resolve para delegated-shared", () => {
    const decision = resolveMailboxScope({ targetUserPrincipalName: "vendas@cliente.com", useApplicationPermissions: false });
    expect(decision.scope.mode).toBe("delegated-shared");
    expect(decision.requiresApplicationAccessPolicy).toBe(false);
  });

  it("com UPN alvo e permissão de aplicação, resolve para application-shared e EXIGE Application Access Policy", () => {
    const decision = resolveMailboxScope({ targetUserPrincipalName: "vendas@cliente.com", useApplicationPermissions: true });
    expect(decision.scope.mode).toBe("application-shared");
    expect(decision.requiresApplicationAccessPolicy).toBe(true);
  });
});

describe("construção do caminho do recurso Graph a partir do escopo", () => {
  it("modo own usa /me/...", () => {
    expect(resolveMailboxResourcePath({ mode: "own" }, "/messages")).toBe("/me/messages");
  });

  it("modo delegated-shared usa /users/{upn}/...", () => {
    expect(resolveMailboxResourcePath({ mode: "delegated-shared", targetUserPrincipalName: "vendas@cliente.com" }, "/messages")).toBe("/users/vendas@cliente.com/messages");
  });

  it("modo application-shared usa /users/{upn}/... (token de aplicação não tem /me)", () => {
    expect(resolveMailboxResourcePath({ mode: "application-shared", targetUserPrincipalName: "vendas@cliente.com" }, "/messages")).toBe("/users/vendas@cliente.com/messages");
  });

  it("modo shared sem UPN falha explicitamente, nunca monta um caminho ambíguo", () => {
    expect(() => resolveMailboxResourcePath({ mode: "delegated-shared" }, "/messages")).toThrow();
  });
});
