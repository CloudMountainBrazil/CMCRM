import { describe, expect, it } from "vitest";
import { dedupeMessages, findCrossMailboxDuplicates } from "../src/gmail/dedup.js";
import type { SyncedMessage } from "../src/gmail/types.js";

function msg(overrides: Partial<SyncedMessage> & { gmailMessageId: string }): SyncedMessage {
  return { threadId: "t-1", internalDateMs: 1000, mailboxId: "mb-1", ...overrides };
}

describe("dedup", () => {
  it("mantém uma única cópia quando a mesma mensagem vem do sync incremental e da reconciliação", () => {
    const incremental = [msg({ gmailMessageId: "m1" })];
    const reconciliation = [msg({ gmailMessageId: "m1" }), msg({ gmailMessageId: "m2" })];
    const result = dedupeMessages([incremental, reconciliation]);
    expect(result.unique.map((m) => m.gmailMessageId).sort()).toEqual(["m1", "m2"]);
    expect(result.duplicateCount).toBe(1);
    expect(result.duplicateGmailMessageIds).toEqual(["m1"]);
  });

  it("não reporta duplicata quando não há sobreposição", () => {
    const result = dedupeMessages([[msg({ gmailMessageId: "m1" })], [msg({ gmailMessageId: "m2" })]]);
    expect(result.duplicateCount).toBe(0);
    expect(result.unique).toHaveLength(2);
  });

  it("prefere a versão com internetMessageId quando uma fonte tem metadado parcial", () => {
    const partial = [msg({ gmailMessageId: "m1" })];
    const complete = [msg({ gmailMessageId: "m1", internetMessageId: "<a@example.com>" })];
    const result = dedupeMessages([partial, complete]);
    expect(result.unique[0]?.internetMessageId).toBe("<a@example.com>");
  });

  it("conta corretamente 3 ocorrências da mesma mensagem em fontes diferentes", () => {
    const result = dedupeMessages([[msg({ gmailMessageId: "m1" })], [msg({ gmailMessageId: "m1" })], [msg({ gmailMessageId: "m1" })]]);
    expect(result.duplicateCount).toBe(2);
    expect(result.unique).toHaveLength(1);
  });

  it("lista vazia não quebra e não reporta duplicata", () => {
    const result = dedupeMessages([]);
    expect(result.unique).toEqual([]);
    expect(result.duplicateCount).toBe(0);
  });

  it("detecta duplicata cross-mailbox pelo Message-ID (trabalho futuro documentado)", () => {
    const messages = [
      msg({ gmailMessageId: "mbA-1", mailboxId: "mb-A", internetMessageId: "<shared@example.com>" }),
      msg({ gmailMessageId: "mbB-1", mailboxId: "mb-B", internetMessageId: "<shared@example.com>" }),
    ];
    const duplicates = findCrossMailboxDuplicates(messages);
    expect(duplicates.size).toBe(1);
    expect(duplicates.get("<shared@example.com>")).toHaveLength(2);
  });

  it("não reporta cross-mailbox quando internetMessageId está ausente", () => {
    const messages = [msg({ gmailMessageId: "mbA-1", mailboxId: "mb-A" }), msg({ gmailMessageId: "mbB-1", mailboxId: "mb-B" })];
    expect(findCrossMailboxDuplicates(messages).size).toBe(0);
  });
});
