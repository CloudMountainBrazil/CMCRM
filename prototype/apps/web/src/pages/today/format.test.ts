import { describe, expect, it } from "vitest";
import {
  communicationRoute,
  companyIdFromSlug,
  companyInitials,
  companyRoute,
  formatCurrencyBRL,
  formatDaysAgo,
  formatDeltaPct,
  formatDeltaPts,
  meetingRoute,
  opportunityIdFromSlug,
  opportunityRoute,
} from "./format";

describe("format — helpers de Meu Dia (Fase 6)", () => {
  it("companyRoute resolve o slug de cada uma das 12 empresas do dataset e cai para a lista sem id (Fase 8)", () => {
    expect(companyRoute("company-atlas-engenharia")).toBe("/app/companies/atlas");
    expect(companyRoute("company-orion-telecom")).toBe("/app/companies/orion-telecom");
    expect(companyRoute("company-vale-norte")).toBe("/app/companies/vale-norte");
    expect(companyRoute("company-inexistente")).toBe("/app/companies");
    expect(companyRoute(undefined)).toBe("/app/companies");
  });

  it("companyIdFromSlug é o inverso de companyRoute para as 12 empresas do dataset (Fase 8)", () => {
    expect(companyIdFromSlug("atlas")).toBe("company-atlas-engenharia");
    expect(companyIdFromSlug("orion-telecom")).toBe("company-orion-telecom");
    expect(companyIdFromSlug("slug-inexistente")).toBeUndefined();
    expect(companyIdFromSlug(undefined)).toBeUndefined();
  });

  it("communicationRoute resolve o e-mail da Atlas e cai para a lista nas demais", () => {
    expect(communicationRoute("comm-carlos-revisao")).toBe("/app/communications/email-atlas");
    expect(communicationRoute("comm-atlas-servicos-aguardando")).toBe("/app/communications");
    expect(communicationRoute(undefined)).toBe("/app/communications");
  });

  it("meetingRoute resolve a reunião da Atlas e cai para a lista nas demais", () => {
    expect(meetingRoute("meeting-atlas-revisao-proposta")).toBe("/app/meetings/atlas");
    expect(meetingRoute("meeting-forecast-interno")).toBe("/app/meetings");
  });

  it("opportunityRoute resolve o slug de cada uma das 12 oportunidades do dataset e cai para a lista sem id (Fase 9)", () => {
    expect(opportunityRoute("opp-expansao-datacenter")).toBe("/app/opportunities/atlas-datacenter");
    expect(opportunityRoute("opp-metrovia")).toBe("/app/opportunities/metrovia");
    expect(opportunityRoute("opp-inexistente")).toBe("/app/opportunities");
    expect(opportunityRoute(undefined)).toBe("/app/opportunities");
  });

  it("opportunityIdFromSlug é o inverso de opportunityRoute para as 12 oportunidades do dataset (Fase 9)", () => {
    expect(opportunityIdFromSlug("atlas-datacenter")).toBe("opp-expansao-datacenter");
    expect(opportunityIdFromSlug("metrovia")).toBe("opp-metrovia");
    expect(opportunityIdFromSlug("slug-inexistente")).toBeUndefined();
    expect(opportunityIdFromSlug(undefined)).toBeUndefined();
  });

  it("companyInitials extrai as iniciais de nomes com uma ou mais palavras", () => {
    expect(companyInitials("Atlas Engenharia")).toBe("AE");
    expect(companyInitials("Metrovia")).toBe("M");
  });

  it("formatCurrencyBRL abrevia milhões e milhares", () => {
    expect(formatCurrencyBRL(1_480_000)).toBe("R$ 1,48M");
    expect(formatCurrencyBRL(210_000)).toBe("R$ 210mil");
  });

  it("formatDeltaPct e formatDeltaPts usam seta para cima/baixo conforme o sinal", () => {
    expect(formatDeltaPct(12)).toBe("▲ 12%");
    expect(formatDeltaPct(-18)).toBe("▼ 18%");
    expect(formatDeltaPts(4)).toBe("▲ 4 pts");
    expect(formatDeltaPts(-2)).toBe("▼ 2 pts");
  });

  it("formatDaysAgo pluraliza corretamente", () => {
    expect(formatDaysAgo(1)).toBe("há 1 dia");
    expect(formatDaysAgo(2)).toBe("há 2 dias");
  });
});
