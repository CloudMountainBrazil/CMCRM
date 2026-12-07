import { describe, expect, it, vi } from "vitest";
import {
  MailRecipientBlockedError,
  parseMailAllowlist,
  sendMail,
  assertRecipientsAllowed,
} from "../src/mail-guard.js";

/** S-INV-02: trava de destinatário no helper único de envio (lista vazia = comportamento de sempre). */
const transport = () => ({ sendMail: vi.fn(async () => ({ messageId: "x" })) });

describe("parseMailAllowlist", () => {
  it("normaliza, remove @, *. e repetição", () => {
    expect(parseMailAllowlist(" Exemplo.com, @exemplo.com ; *.interno.local  ")).toEqual([
      "exemplo.com",
      "interno.local",
    ]);
  });
  it("vazio/ausente = sem lista", () => {
    expect(parseMailAllowlist("")).toEqual([]);
    expect(parseMailAllowlist(undefined)).toEqual([]);
  });
});

describe("sendMail com allowlist", () => {
  it("lista vazia: envia para qualquer domínio (comportamento atual)", async () => {
    const t = transport();
    await sendMail(t, { to: "alguem@externo.net" }, { allowlist: [] });
    expect(t.sendMail).toHaveBeenCalledOnce();
  });

  it("sem opção e sem variável no ambiente: envia (default desligado)", async () => {
    const t = transport();
    await sendMail(t, { to: "alguem@externo.net" }, { env: {} });
    expect(t.sendMail).toHaveBeenCalledOnce();
  });

  it("domínio fora da lista: recusa e NÃO toca o transporte", async () => {
    const t = transport();
    await expect(
      sendMail(t, { to: "alguem@externo.net" }, { allowlist: ["cloudmountain.com.br"] }),
    ).rejects.toBeInstanceOf(MailRecipientBlockedError);
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it("lê a variável do ambiente", async () => {
    const t = transport();
    const env = { CMCRM_MAIL_ALLOWED_RECIPIENT_DOMAINS: "cloudmountain.com.br" };
    await expect(sendMail(t, { to: "x@externo.net" }, { env })).rejects.toBeInstanceOf(
      MailRecipientBlockedError,
    );
    await sendMail(t, { to: "x@cloudmountain.com.br" }, { env });
    expect(t.sendMail).toHaveBeenCalledOnce();
  });

  it("domínio da lista e subdomínio passam; sufixo parecido não", async () => {
    const t = transport();
    const allowlist = ["cloudmountain.com.br"];
    await sendMail(t, { to: "a@cloudmountain.com.br" }, { allowlist });
    await sendMail(t, { to: "a@mail.cloudmountain.com.br" }, { allowlist });
    await expect(
      sendMail(t, { to: "a@evilcloudmountain.com.br" }, { allowlist }),
    ).rejects.toBeInstanceOf(MailRecipientBlockedError);
    await expect(
      sendMail(t, { to: "a@cloudmountain.com.br.evil.net" }, { allowlist }),
    ).rejects.toBeInstanceOf(MailRecipientBlockedError);
    expect(t.sendMail).toHaveBeenCalledTimes(2);
  });

  it("um destinatário de fora em cc ou bcc recusa a mensagem inteira", async () => {
    const t = transport();
    const allowlist = ["a.com"];
    await expect(
      sendMail(t, { to: "x@a.com", cc: ["y@a.com", "z@fora.com"] }, { allowlist }),
    ).rejects.toBeInstanceOf(MailRecipientBlockedError);
    await expect(
      sendMail(t, { to: "x@a.com", bcc: "z@fora.com" }, { allowlist }),
    ).rejects.toBeInstanceOf(MailRecipientBlockedError);
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it("lista separada por vírgula e formato 'Nome <endereço>'", () => {
    expect(() =>
      assertRecipientsAllowed(['"Fulano, o Grande" <f@a.com>, b@a.com'], ["a.com"]),
    ).not.toThrow();
    expect(() => assertRecipientsAllowed(["Fulano <f@a.com>, b@fora.com"], ["a.com"])).toThrow(
      MailRecipientBlockedError,
    );
  });

  it("endereço ilegível é recusado (falha fechada) e envelope.to também conta", () => {
    expect(() => assertRecipientsAllowed(["sem-arroba"], ["a.com"])).toThrow(
      MailRecipientBlockedError,
    );
    expect(() => assertRecipientsAllowed([{ address: "x@fora.com" }], ["a.com"])).toThrow(
      MailRecipientBlockedError,
    );
    expect(() => assertRecipientsAllowed([undefined], ["a.com"])).not.toThrow();
  });
});
