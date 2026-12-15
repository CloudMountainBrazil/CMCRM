import { describe, expect, it } from "vitest";
import { escolherPropostaAprovada } from "../../src/modules/opportunity-products/opportunity-products.service.js";

/**
 * C5 (decisão do dono, 24/09/2026) — a regra de escolha da proposta do BOM aprovado, isolada da
 * trilha real: `escolherPropostaAprovada` recebe as linhas de `ValueTrailService.
 * listarDaOportunidade` (já ordenadas DESC por `occurredAt`, contrato do método) e não reaplica
 * `VALOR_VALE`/`tipoCarregaPreco` (privados de `presales-inbound.service.ts`) — esse filtro já
 * decidiu, antes da linha existir, se a proposta vale preço (D21). Por isso "ignora rascunho/
 * rejeitada" aqui significa "ignora qualquer linha cuja origem não seja `proposal`", porque uma
 * proposta rascunho/em aprovação/rejeitada NUNCA chega a gravar uma linha `source: "proposal"` —
 * é exatamente esse contrato que estes três casos verificam.
 */
describe("escolherPropostaAprovada (C5 — BOM aprovado, aba Produtos)", () => {
  it("escolhe a proposta aprovada MAIS RECENTE quando há mais de uma na trilha", () => {
    const linhas = [
      { source: "proposal" as const, proposalId: "proposta-mais-recente" },
      { source: "vendedor" as const, proposalId: null },
      { source: "proposal" as const, proposalId: "proposta-antiga" },
    ];
    expect(escolherPropostaAprovada(linhas)).toBe("proposta-mais-recente");
  });

  it("ignora linha mais recente que não é de proposta (vendedor/pricing) — nunca usa o valor delas como BOM", () => {
    const linhas = [
      { source: "pricing" as const, proposalId: null },
      { source: "ia" as const, proposalId: null },
      { source: "proposal" as const, proposalId: "unica-proposta-aprovada" },
    ];
    expect(escolherPropostaAprovada(linhas)).toBe("unica-proposta-aprovada");
  });

  it("sem nenhuma linha de origem proposta (rascunho/em aprovação/rejeitada nunca gravam a trilha) devolve null", () => {
    const linhas = [
      { source: "vendedor" as const, proposalId: null },
      { source: "pricing" as const, proposalId: null },
    ];
    expect(escolherPropostaAprovada(linhas)).toBeNull();
    expect(escolherPropostaAprovada([])).toBeNull();
  });
});
