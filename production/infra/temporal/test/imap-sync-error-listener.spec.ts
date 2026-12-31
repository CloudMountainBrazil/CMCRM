import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { Kysely } from "kysely";
import type { Database } from "db";
import type { CustomEmailConnectionRow } from "../src/integrations/imap-sync.js";

/**
 * Fase 14 Tema 4 (correção da queda do worker, 24/09/2026) — prova de comportamento, não de
 * tipo: `syncCustomEmailConnection` cria um `ImapFlow` (EventEmitter) e, antes desta correção,
 * nunca registrava `client.on('error', ...)`. Um evento 'error' sem listener é exceção não
 * capturada no Node — mata o PROCESSO inteiro (não só rejeita a promessa desta função), o que
 * em produção derrubou o worker do Temporal com uma atividade de IA em andamento junto
 * (RestartCount=84 medido no host de demo em 24/09/2026, `docker logs cmcrm-dedicated-worker`
 * com "Emitted 'error' event on ImapFlow instance").
 *
 * O mock reproduz a dupla real do ImapFlow quando o servidor derruba a sessão: emite 'error' NA
 * INSTÂNCIA e rejeita o comando pendente (aqui, `getMailboxLock`) — as duas coisas acontecem,
 * não uma no lugar da outra. Sem o listener registrado ANTES do `connect()`, o
 * `client.emit('error', ...)` abaixo relança de volta para o chamador (comportamento padrão do
 * Node para EventEmitter sem listener de 'error') e este teste falha por exceção não tratada,
 * não por assertion — é assim que ele prova a queda de verdade, não só o sintoma.
 */

class FakeImapFlow extends EventEmitter {
  static instances: FakeImapFlow[] = [];
  usable = false;
  private pendingReject: ((err: Error) => void) | null = null;

  constructor(_options: unknown) {
    super();
    FakeImapFlow.instances.push(this);
  }

  connect = vi.fn(async () => {
    this.usable = true;
  });

  getMailboxLock = vi.fn(
    () =>
      new Promise((_resolve, reject) => {
        this.pendingReject = reject;
      }),
  );

  logout = vi.fn(async () => {
    this.usable = false;
  });

  simulateConnectionDrop(err: Error) {
    this.usable = false;
    this.emit("error", err);
    this.pendingReject?.(err);
  }
}

vi.mock("imapflow", () => ({ ImapFlow: FakeImapFlow }));

vi.mock("integrations-security", async (original) => ({
  ...(await original<typeof import("integrations-security")>()),
  resolvePublicHost: vi.fn(async (host: string) => host),
  decryptSecret: vi.fn(() => "senha-fake-de-teste"),
}));

const { syncCustomEmailConnection } = await import("../src/integrations/imap-sync.js");

function fakeConnection(): CustomEmailConnectionRow {
  return {
    id: "conexao-fake-1",
    organization_id: "org-fake-1",
    user_id: null,
    imap_host: "imap.teste.invalido",
    imap_port: 993,
    imap_use_tls: true,
    username: "usuario@teste.invalido",
    password_encrypted: "irrelevante-nao-descriptografado-de-verdade-neste-teste",
    last_synced_at: null,
  };
}

describe("syncCustomEmailConnection — queda do worker quando o servidor IMAP derruba a sessão (Fase 14 Tema 4)", () => {
  it("emite 'error' na instância do ImapFlow e NÃO derruba o processo — função devolve status 'erro' com mensagem", async () => {
    FakeImapFlow.instances.length = 0;
    const db = {} as Kysely<Database>;

    const resultPromise = syncCustomEmailConnection(db, fakeConnection());

    await vi.waitFor(() => {
      expect(FakeImapFlow.instances).toHaveLength(1);
      expect(FakeImapFlow.instances[0]!.getMailboxLock).toHaveBeenCalled();
    });

    const client = FakeImapFlow.instances[0]!;
    client.simulateConnectionDrop(new Error("Connection not available"));

    const result = await resultPromise;

    expect(result.status).toBe("erro");
    expect(result.errorMessage).toBe("Connection not available");
    expect(result.connectionId).toBe("conexao-fake-1");
    // `client.usable` já está falso quando o catch roda (sessão caiu) — a correção do item 2
    // (nunca chamar `logout()` sem sessão aberta/usável) significa que ele NEM É CHAMADO aqui,
    // e não apenas "chamado e o erro dele engolido".
    expect(client.logout).not.toHaveBeenCalled();
  });
});
