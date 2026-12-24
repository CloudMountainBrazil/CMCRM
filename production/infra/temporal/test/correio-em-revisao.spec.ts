import { describe, expect, it, vi } from "vitest";

// Qualquer abertura de banco ou de caixa IMAP reprova: o bloqueio tem de vir ANTES.
const banco = vi.fn(() => {
  throw new Error("não podia abrir o banco");
});
vi.mock("db", async (original) => ({ ...(await original<object>()), createDb: banco, createPool: banco }));
const imap = vi.fn();
vi.mock("imapflow", () => ({ ImapFlow: imap }));

const a = await import("../src/activities.js");
const ids = { organizationId: "o", connectionId: "c" };

/** Parecer jurídico, questão 22 (22/12/2026): correio integrado desligado. */
describe("correio integrado em revisão", () => {
  it("o poll IMAP não lê conexão, senha nem caixa", async () => {
    expect(await a.runImapPoll()).toEqual({ connectionsScanned: 0, messagesIngested: 0, connectionsWithError: 0 });
    expect(imap).not.toHaveBeenCalled();
  });
  it("Gmail e Outlook: nem watch de correio, nem ingestão", async () => {
    expect(await a.renewGmailWatchActivity(ids)).toEqual({ expiresAtMs: null });
    expect(await a.renewGraphSubscriptionActivity({ ...ids, resource: "graph_mail" })).toEqual({ expiresAtMs: null });
    expect(await a.ingestGoogleNotificationActivity(ids)).toEqual({ messagesIngested: 0 });
    expect(await a.ingestMicrosoftNotificationActivity({ ...ids, resource: "graph_mail" })).toEqual({ messagesIngested: 0 });
    expect(banco).not.toHaveBeenCalled();
  });
});
