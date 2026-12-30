import { describe, expect, it } from "vitest";
import { avisoDePrazo } from "./comum.js";

describe("aviso de prazo da licitação", () => {
  const agora = new Date("2030-01-10T15:00:00Z"); // 12h em Brasília
  it("conta os dias no calendário de Brasília e só avisa o que vence em até 7", () => {
    expect(avisoDePrazo(null, agora)).toBeNull();
    expect(avisoDePrazo("2030-01-10T14:00:00Z", agora)).toBe("Prazo encerrado");
    // 23h de hoje em Brasília já é amanhã em UTC.
    expect(avisoDePrazo("2030-01-11T02:00:00Z", agora)).toBe("Vence hoje");
    expect(avisoDePrazo("2030-01-11T13:00:00Z", agora)).toBe("Vence amanhã");
    expect(avisoDePrazo("2030-01-17T13:00:00Z", agora)).toBe("Vence em 7 dias");
    expect(avisoDePrazo("2030-01-18T13:00:00Z", agora)).toBeNull();
  });
});
