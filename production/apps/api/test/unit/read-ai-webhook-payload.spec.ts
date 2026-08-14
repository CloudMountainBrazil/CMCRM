import { describe, expect, it } from "vitest";
import { parseReadaiWebhookPayload } from "../../src/modules/integrations/readai/read-ai-webhook-payload.js";

describe("parseReadaiWebhookPayload", () => {
  it("extrai o payload real com todas as seções", () => {
    const parsed = parseReadaiWebhookPayload({
      meetingId: "ext-1",
      title: "Reunião de descoberta",
      summary: "Cliente pediu desconto e mencionou o concorrente X.",
      transcript: "fala real da reunião...",
      chapters: [{ title: "Abertura", startSeconds: 0 }],
      actionItems: [{ text: "Enviar proposta", assignee: "vendedor@empresa.com" }],
      participants: [{ name: "Maria Silva", email: "maria@cliente.com", role: "Decisora" }],
      topics: [{ label: "Preço acima do orçamento", isObjection: true }],
      calendarEventId: "cal-1",
    });
    expect(parsed.externalMeetingId).toBe("ext-1");
    expect(parsed.participants).toHaveLength(1);
    expect(parsed.topics[0]?.isObjection).toBe(true);
    expect(parsed.actionItems[0]?.text).toBe("Enviar proposta");
  });

  it("rejeita corpo sem meetingId (não há como fazer upsert idempotente sem ele)", () => {
    expect(() => parseReadaiWebhookPayload({ summary: "sem id" })).toThrow(/meetingId/);
  });

  it("descarta itens malformados individualmente em vez de derrubar o webhook inteiro", () => {
    const parsed = parseReadaiWebhookPayload({
      meetingId: "ext-2",
      participants: [{ name: "Válido" }, { email: "sem-nome@x.com" }, "string-invalida"],
      topics: [{ label: "válido" }, {}],
    });
    expect(parsed.participants).toEqual([{ name: "Válido", email: undefined, role: undefined }]);
    expect(parsed.topics).toEqual([{ label: "válido", isObjection: undefined }]);
  });

  it("corpo mínimo (só meetingId) não lança", () => {
    const parsed = parseReadaiWebhookPayload({ meetingId: "ext-3" });
    expect(parsed.summary).toBeNull();
    expect(parsed.participants).toEqual([]);
  });
});
