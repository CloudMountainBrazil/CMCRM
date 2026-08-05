import { describe, expect, it } from "vitest";
import { groupMessagesByThread } from "../src/gmail/thread.js";
import type { SyncedMessage } from "../src/gmail/types.js";

function msg(id: string, threadId: string, dateMs: number): SyncedMessage {
  return { gmailMessageId: id, threadId, internalDateMs: dateMs, mailboxId: "mb-1" };
}

describe("thread grouping", () => {
  it("agrupa mensagens do mesmo threadId, ordenadas cronologicamente dentro do thread", () => {
    const threads = groupMessagesByThread([msg("m3", "t1", 3000), msg("m1", "t1", 1000), msg("m2", "t1", 2000)]);
    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages.map((m) => m.gmailMessageId)).toEqual(["m1", "m2", "m3"]);
  });

  it("separa mensagens de threadId diferentes em threads distintos", () => {
    const threads = groupMessagesByThread([msg("m1", "t1", 1000), msg("m2", "t2", 1500)]);
    expect(threads).toHaveLength(2);
  });

  it("ordena a lista de threads pela mensagem mais recente primeiro", () => {
    const threads = groupMessagesByThread([msg("m1", "t-antigo", 1000), msg("m2", "t-recente", 5000)]);
    expect(threads.map((t) => t.threadId)).toEqual(["t-recente", "t-antigo"]);
  });

  it("latestMessage é sempre a mensagem de maior internalDateMs do thread", () => {
    const threads = groupMessagesByThread([msg("m1", "t1", 1000), msg("m2", "t1", 9000), msg("m3", "t1", 5000)]);
    expect(threads[0]?.latestMessage.gmailMessageId).toBe("m2");
  });

  it("lista vazia produz zero threads", () => {
    expect(groupMessagesByThread([])).toEqual([]);
  });

  it("um único thread com uma única mensagem", () => {
    const threads = groupMessagesByThread([msg("m1", "t1", 1000)]);
    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages).toHaveLength(1);
  });
});
