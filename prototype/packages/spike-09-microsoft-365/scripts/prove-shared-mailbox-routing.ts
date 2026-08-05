import { resolveMailboxScope, resolveMailboxResourcePath } from "../src/mailbox/sharedMailboxPolicy.js";

// Lógica pura (doc 06 §22 "shared mailbox" — critério que NÃO existe no Spike 8/Google) — roda
// hoje, sem nenhuma credencial real.
const own = resolveMailboxScope({ useApplicationPermissions: false });
console.log("[prove-shared-mailbox-routing] sem UPN alvo → modo own:", own.scope.mode === "own");
console.log("[prove-shared-mailbox-routing] modo own → caminho /me/messages:", resolveMailboxResourcePath(own.scope, "/messages") === "/me/messages");
console.log("[prove-shared-mailbox-routing] modo own não exige Application Access Policy:", own.requiresApplicationAccessPolicy === false);

const delegatedShared = resolveMailboxScope({ targetUserPrincipalName: "vendas@clientedomain.com", useApplicationPermissions: false });
console.log("[prove-shared-mailbox-routing] UPN alvo + delegado → modo delegated-shared:", delegatedShared.scope.mode === "delegated-shared");
console.log(
  "[prove-shared-mailbox-routing] modo delegated-shared → caminho /users/{upn}/messages:",
  resolveMailboxResourcePath(delegatedShared.scope, "/messages") === "/users/vendas@clientedomain.com/messages",
);
console.log("[prove-shared-mailbox-routing] delegated-shared não exige Application Access Policy (autorização já é do Exchange):", delegatedShared.requiresApplicationAccessPolicy === false);

const applicationShared = resolveMailboxScope({ targetUserPrincipalName: "vendas@clientedomain.com", useApplicationPermissions: true });
console.log("[prove-shared-mailbox-routing] UPN alvo + aplicação → modo application-shared:", applicationShared.scope.mode === "application-shared");
console.log(
  "[prove-shared-mailbox-routing] application-shared EXIGE Application Access Policy (achado de segurança real — app-only alcança o tenant inteiro sem isso):",
  applicationShared.requiresApplicationAccessPolicy === true,
);

let threwWithoutUpn = false;
try {
  resolveMailboxResourcePath({ mode: "delegated-shared" }, "/messages");
} catch {
  threwWithoutUpn = true;
}
console.log("[prove-shared-mailbox-routing] modo shared sem UPN falha explicitamente (nunca monta caminho ambíguo):", threwWithoutUpn === true);
