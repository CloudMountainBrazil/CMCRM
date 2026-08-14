import { describe, expect, it } from "vitest";
import {
  composeReadaiActionItems,
  composeReadaiBriefingSummary,
  extractCandidateDomains,
} from "../src/integrations/readai-matching.js";

/**
 * Fase 7 do doc 14 — helpers puros do matching automático (`processReadAiMeetingActivity`,
 * `activities.ts`). O que decide se uma reunião do Read.ai casa sozinha com uma empresa é
 * `extractCandidateDomains` (domínio único, excluindo webmail público) — esta é a peça mais
 * crítica de acertar, então testada isolada da activity (que precisaria de banco real).
 */
describe("extractCandidateDomains", () => {
  const publicDomains = new Set(["gmail.com", "hotmail.com"]);

  it("um domínio corporativo único vira candidato de match", () => {
    const domains = extractCandidateDomains(
      [{ name: "Maria", email: "maria@clientereal.com.br" }, { name: "João", email: "joao@clientereal.com.br" }],
      publicDomains,
    );
    expect(domains).toEqual(["clientereal.com.br"]);
  });

  it("domínio de webmail público nunca vira candidato (mesma lista do imap-sync)", () => {
    const domains = extractCandidateDomains([{ name: "Alguém", email: "alguem@gmail.com" }], publicDomains);
    expect(domains).toEqual([]);
  });

  it("múltiplos domínios corporativos distintos ficam todos candidatos (ambiguidade decidida depois, contra `companies`)", () => {
    const domains = extractCandidateDomains(
      [{ name: "A", email: "a@empresa-a.com" }, { name: "B", email: "b@empresa-b.com" }],
      publicDomains,
    );
    expect(domains.sort()).toEqual(["empresa-a.com", "empresa-b.com"]);
  });

  it("participante sem e-mail é ignorado, não quebra a extração", () => {
    const domains = extractCandidateDomains([{ name: "Sem e-mail" }], publicDomains);
    expect(domains).toEqual([]);
  });
});

describe("composeReadaiBriefingSummary / composeReadaiActionItems (cópia de apps/api, mesma sincronia)", () => {
  it("compõe resumo com participantes e tópicos de objeção", () => {
    const text = composeReadaiBriefingSummary(
      "Resumo real.",
      [{ name: "Maria", role: "Decisora" }],
      [{ label: "Preço", isObjection: true }],
    );
    expect(text).toContain("Maria");
    expect(text).toContain("Preço");
  });

  it("action items vazios devolvem null", () => {
    expect(composeReadaiActionItems([])).toBeNull();
  });
});
