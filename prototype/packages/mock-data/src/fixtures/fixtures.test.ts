import { describe, expect, it } from "vitest";
import { baseSnapshot, cloneBaseSnapshot } from "./index";

function collectIds<T extends { id: string }>(items: T[]): string[] {
  return items.map((item) => item.id);
}

function hasUniqueValues(values: string[]): boolean {
  return new Set(values).size === values.length;
}

describe("baseSnapshot — fidelidade ao doc 05 §6", () => {
  it("tem os 6 usuários canônicos do doc 05 §6.1, todos com id único", () => {
    expect(baseSnapshot.users).toHaveLength(6);
    expect(hasUniqueValues(collectIds(baseSnapshot.users))).toBe(true);
  });

  it("tem o grupo econômico Atlas Holding com as 3 empresas do grupo", () => {
    const atlasHolding = baseSnapshot.economicGroups.find((group) => group.id === "eg-atlas-holding");
    expect(atlasHolding?.companyIds).toEqual(
      expect.arrayContaining(["company-atlas-engenharia", "company-atlas-servicos", "company-atlas-datacenters"]),
    );
  });

  it("tem as 4 pessoas da Atlas Engenharia do doc 05 §6.4, todas vinculadas à empresa", () => {
    expect(baseSnapshot.people).toHaveLength(4);
    for (const person of baseSnapshot.people) {
      expect(person.companyLinks.some((link) => link.companyId === "company-atlas-engenharia" && link.isCurrent)).toBe(true);
    }
  });

  it("o pipeline padrão tem exatamente as 7 etapas do funil (doc 01 §7.9 / doc 07 §2.11)", () => {
    expect(baseSnapshot.pipelines).toHaveLength(1);
    const stageIds = baseSnapshot.pipelines[0]!.stages.map((stage) => stage.id);
    expect(stageIds).toEqual(["novo-lead", "qualificacao", "diagnostico", "proposta-enviada", "negociacao", "ganhas", "perdidas"]);
  });

  it("Expansão Data Center + Renovação CFTV somam o pipeline aberto de R$ 1.060.000 da Atlas Engenharia (doc 05 §6.3)", () => {
    const atlasOpenValue = baseSnapshot.opportunities
      .filter((opportunity) => opportunity.companyId === "company-atlas-engenharia" && opportunity.status === "aberta")
      .reduce((total, opportunity) => total + opportunity.value, 0);
    expect(atlasOpenValue).toBe(1_060_000);
  });

  it("Vale Norte Mineração é a única oportunidade na coluna Perdida, com o motivo do doc 05 §6.6", () => {
    const lost = baseSnapshot.opportunities.filter((opportunity) => opportunity.stageId === "perdidas");
    expect(lost).toHaveLength(1);
    expect(lost[0]!.companyId).toBe("company-vale-norte");
    expect(lost[0]!.outcomeReason).toContain("concorrente por preço");
  });

  it("todas as 7 colunas do funil têm ao menos uma oportunidade no cenário base", () => {
    const stageIds = baseSnapshot.pipelines[0]!.stages.map((stage) => stage.id);
    for (const stageId of stageIds) {
      const count = baseSnapshot.opportunities.filter((opportunity) => opportunity.stageId === stageId).length;
      expect(count, `etapa ${stageId} sem oportunidades`).toBeGreaterThan(0);
    }
  });

  it("ids de empresa, pessoa e oportunidade são únicos", () => {
    expect(hasUniqueValues(collectIds(baseSnapshot.companies))).toBe(true);
    expect(hasUniqueValues(collectIds(baseSnapshot.people))).toBe(true);
    expect(hasUniqueValues(collectIds(baseSnapshot.opportunities))).toBe(true);
  });

  it("toda oportunidade referencia uma empresa e um usuário responsável existentes", () => {
    const companyIds = new Set(collectIds(baseSnapshot.companies));
    const userIds = new Set(collectIds(baseSnapshot.users));
    for (const opportunity of baseSnapshot.opportunities) {
      expect(companyIds.has(opportunity.companyId), `empresa ausente: ${opportunity.companyId}`).toBe(true);
      expect(userIds.has(opportunity.ownerUserId), `usuário ausente: ${opportunity.ownerUserId}`).toBe(true);
    }
  });

  it("tem os 7 agentes do doc 05 §6.9", () => {
    expect(baseSnapshot.agents).toHaveLength(7);
  });
});

describe("cloneBaseSnapshot", () => {
  it("retorna uma cópia independente — mutar o clone não afeta o baseSnapshot", () => {
    const clone = cloneBaseSnapshot();
    clone.companies.pop();
    clone.organization.displayName = "Mutado";
    expect(baseSnapshot.companies.length).toBeGreaterThan(clone.companies.length);
    expect(baseSnapshot.organization.displayName).not.toBe("Mutado");
  });
});
