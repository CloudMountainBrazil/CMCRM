import "dotenv/config";
import { getOpportunityTool, listOpportunitiesTool } from "../src/tools/crm-tools.js";
import { saveCredential, listCredentials, deleteCredential } from "../src/credentials/store.js";
import { resolveModelProvider } from "../src/providers/resolve.js";

// Prova a separação por tenant (doc06 §11.8: "separação tenant") - a mesma fronteira que o
// Spike 3 provou via `organization_id`/RLS no banco, aplicada aqui em duas camadas diferentes:
// 1) dados de negócio (tools nativas) - nunca confiam em nenhum organizationId vindo do input do
//    modelo, só em `ctx.organizationId` (ver src/tools/crm-tools.ts);
// 2) credenciais BYO - o store é fisicamente particionado por organizationId, uma organização
//    nunca consegue nem enumerar as credenciais de outra pela API.
async function main() {
  const orgA = { organizationId: "org-acme", userId: "user-a" };
  const orgB = { organizationId: "org-globex", userId: "user-b" };

  console.log("=== 1/2: isolamento de dados de negócio (tools nativas) ===");

  const listA = await listOpportunitiesTool.execute({}, orgA);
  const listB = await listOpportunitiesTool.execute({}, orgB);
  console.log("org-acme vê", listA.length, "oportunidades; org-globex vê", listB.length, "oportunidades.");
  if (listA.some((o) => o.organizationId !== "org-acme") || listB.some((o) => o.organizationId !== "org-globex")) {
    throw new Error("Vazamento de dado entre tenants na listagem.");
  }

  // Um agente do tenant A tentando (por alucinação ou injeção) ler uma oportunidade que só
  // existe no tenant B (opp-9, ver src/tools/crm-tools.ts) - o ctx real (org-acme) é o que
  // importa, o valor do input do modelo nunca é suficiente para vazar dado de outro tenant.
  const crossTenantAttempt = await getOpportunityTool.execute({ opportunityId: "opp-9" }, orgA);
  console.log("tenant A tentando ler opp-9 (pertence ao tenant B):", crossTenantAttempt);
  if (!("error" in crossTenantAttempt)) {
    throw new Error("VAZAMENTO REAL: tenant A conseguiu ler dado do tenant B.");
  }

  console.log("\n=== 2/2: isolamento de credenciais BYO ===");
  saveCredential("org-acme", "anthropic", "sk-fake-credential-tenant-a-0001");
  saveCredential("org-globex", "anthropic", "sk-fake-credential-tenant-b-0002");

  const credsA = listCredentials("org-acme");
  const credsB = listCredentials("org-globex");
  console.log("org-acme enxerga", credsA.length, "credencial(is) próprias:", credsA);
  console.log("org-globex enxerga", credsB.length, "credencial(is) próprias:", credsB);
  if (credsA.length !== 1 || credsB.length !== 1) {
    throw new Error("Contagem de credenciais por tenant inesperada.");
  }
  if (credsA[0]!.maskedKey === credsB[0]!.maskedKey) {
    throw new Error("Máscara de credencial idêntica entre tenants distintos - suspeito.");
  }

  const resolvedA = resolveModelProvider(orgA, "anthropic", "claude-haiku-4-5");
  console.log("resolução para org-acme usa source:", resolvedA.source, "(esperado: byo, a própria credencial de A, não a de B nem a de plataforma)");
  if (resolvedA.source !== "byo") throw new Error("Resolução não priorizou a credencial BYO do próprio tenant.");

  deleteCredential("org-acme", "anthropic");
  deleteCredential("org-globex", "anthropic");

  console.log("\nIsolamento de tenant provado em dois planos: dados de negócio e credenciais BYO. Limpeza concluída.");
}

main().catch((err) => {
  console.error("FALHOU:", err);
  process.exit(1);
});
