import { describe, expect, it } from "vitest";
import {
  formatDateOnly,
  formatDateOnlyShort,
  formatEventDate,
  formatEventDateShort,
  formatEventDateTime,
  formatEventTime,
  formatRelativeDays,
} from "./datetime.js";

describe("formatDateOnly", () => {
  it("ancora em UTC — não deixa o fuso do navegador puxar a data um dia para trás", () => {
    // Coluna `date` pura do backend (ex. expected_close_date), sem componente de hora.
    expect(formatDateOnly("2026-01-01T00:00:00.000Z")).toBe("01/01/2026");
  });

  it("retorna travessão para valor ausente", () => {
    expect(formatDateOnly(null)).toBe("—");
    expect(formatDateOnly(undefined)).toBe("—");
  });
});

describe("formatEventDate/formatEventDateShort/formatEventDateTime/formatEventTime", () => {
  // Doc 18 §2 item 4, achado real: timestamptz perto da meia-noite em América/São Paulo
  // (UTC-3) trocava de dia quando formatado em UTC. 2026-01-01T02:00:00Z = 2025-12-31 23h
  // em São Paulo — tem que continuar em 31/12, não virar 01/01.
  const midnightBoundaryUtc = "2026-01-01T02:00:00.000Z";

  it("formatEventDate mantém o dia correto no fuso de São Paulo, não em UTC", () => {
    expect(formatEventDate(midnightBoundaryUtc)).toBe("31/12/2025");
  });

  it("formatEventDateShort mostra dia/mês sem ano", () => {
    expect(formatEventDateShort(midnightBoundaryUtc)).toBe("31/12");
  });

  it("formatEventDateTime mostra dia/mês + hora/minuto em São Paulo", () => {
    expect(formatEventDateTime(midnightBoundaryUtc)).toBe("31/12, 23:00");
  });

  it("formatEventTime mostra só hora/minuto em São Paulo", () => {
    expect(formatEventTime(midnightBoundaryUtc)).toBe("23:00");
  });

  it("formatEventDate retorna travessão para valor ausente", () => {
    expect(formatEventDate(null)).toBe("—");
    expect(formatEventDate(undefined)).toBe("—");
  });
});

describe("formatRelativeDays", () => {
  it("retorna travessão para valor ausente", () => {
    expect(formatRelativeDays(null)).toBe("—");
  });

  it("retorna 'Hoje' para a data atual", () => {
    expect(formatRelativeDays(new Date().toISOString())).toBe("Hoje");
  });

  it("retorna 'Ontem' para 1 dia atrás", () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeDays(yesterday)).toBe("Ontem");
  });

  it("retorna 'N dias atrás' para datas mais antigas", () => {
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    expect(formatRelativeDays(fiveDaysAgo)).toBe("5 dias atrás");
  });
});

describe("formatDateOnlyShort — data-calendário do CMSaaS (QA F4 B-F4-001)", () => {
  it("2026-11-10 e 2026-12-10 continuam 10/11 e 10/12, sem recuar um dia no fuso local", () => {
    expect(formatDateOnlyShort("2026-11-10")).toBe("10/11");
    expect(formatDateOnlyShort("2026-12-10")).toBe("10/12");
    expect(formatDateOnlyShort("2026-11-10T00:00:00.000Z")).toBe("10/11");
  });

  it("travessão para ausente", () => {
    expect(formatDateOnlyShort(null)).toBe("—");
  });
});
