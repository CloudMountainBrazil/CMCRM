// Os IPs abaixo SAO o alvo do teste (allowlist SSRF de host-guard.ts) — nao sao endpoint
// hardcoded que deveria vir de config; mesma exceção documentada em host-guard.ts.
/* eslint-disable sonarjs/no-hardcoded-ip */
import { describe, expect, it } from "vitest";
import { rejectLiteralUnsafeHost, resolvePublicHost, UnsafeHostError } from "../src/host-guard.js";

/**
 * Achado HIGH da revisão de segurança independente da Fase 12 (doc 12): sem este guard, o
 * handshake IMAP/SMTP real conectava a QUALQUER host, inclusive rede interna e metadata de
 * nuvem. Zero teste automatizado em QUALQUER das duas cópias duplicadas até esta
 * consolidação (doc 18 §2 Fase 1, item 4) — a lógica nunca tinha rede de segurança própria,
 * só a leitura de código.
 *
 * Todos os casos usam literais de IP (nunca precisam de DNS real) exceto o de "host não
 * encontrado", que usa o TLD `.invalid` (RFC 2606 — reservado para NUNCA resolver de
 * verdade), determinístico com ou sem rede.
 */
describe("resolvePublicHost — allowlist SSRF (doc 12, achado HIGH)", () => {
  it("IP público literal (IPv4): passa sem alterar o endereço", async () => {
    await expect(resolvePublicHost("8.8.8.8")).resolves.toBe("8.8.8.8");
  });

  it("IP público literal (IPv6): passa sem alterar o endereço", async () => {
    await expect(resolvePublicHost("2001:4860:4860::8888")).resolves.toBe("2001:4860:4860::8888");
  });

  it.each([
    ["0.0.0.0", "esta rede"],
    ["10.0.0.1", "RFC 1918"],
    ["100.64.0.1", "CGNAT"],
    ["127.0.0.1", "loopback"],
    ["169.254.169.254", "metadata de nuvem (link-local)"],
    ["172.16.0.1", "RFC 1918"],
    ["192.168.1.1", "RFC 1918"],
    ["198.18.0.1", "benchmarking"],
  ])("IPv4 privado/reservado %s (%s): UnsafeHostError, nunca conecta", async (ip) => {
    await expect(resolvePublicHost(ip)).rejects.toThrow(UnsafeHostError);
  });

  it.each([
    ["::1", "loopback"],
    [
      "::",
      "unspecified — equivalente ao 0.0.0.0 do IPv4 (regressão real pega na revisão de segurança da Fase 1: a consolidação tinha derrubado este caso)",
    ],
    ["fe80::1", "link-local (fe80::/10)"],
    ["fd00::1", "ULA (fc00::/7)"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:10.0.0.1", "IPv4-mapped RFC 1918"],
  ])("IPv6 privado/reservado %s (%s): UnsafeHostError, nunca conecta", async (ip) => {
    await expect(resolvePublicHost(ip)).rejects.toThrow(UnsafeHostError);
  });

  it("hostname que não resolve: UnsafeHostError com mensagem real de host não encontrado", async () => {
    await expect(resolvePublicHost("nao-existe.invalid")).rejects.toThrow(/host não encontrado/);
  });
});

/**
 * CMCRM-F4-009 (achado da F4): `rejectLiteralUnsafeHost` é a parte SEM DNS deste guard —
 * só decide quando o próprio texto já é um IP, nunca resolve nome de domínio (quem faz isso,
 * a cada execução, continua `resolvePublicHost` acima). Prova exatamente o caso que a
 * revisão mediu passando no cadastro de uma regra de automação (`http://127.0.0.1:9`) e só
 * falhando na execução.
 */
describe("rejectLiteralUnsafeHost — mesma allowlist, sem DNS (CMCRM-F4-009)", () => {
  it("IP privado/reservado literal: lança UnsafeHostError", () => {
    expect(() => rejectLiteralUnsafeHost("127.0.0.1")).toThrow(UnsafeHostError);
  });

  it("IP público literal: não lança", () => {
    expect(() => rejectLiteralUnsafeHost("8.8.8.8")).not.toThrow();
  });

  it("nome de domínio: não lança (nunca resolve, decide só na execução)", () => {
    expect(() => rejectLiteralUnsafeHost("exemplo.com")).not.toThrow();
  });
});

/**
 * A-C-04 (CRM-G2): `URL.hostname` devolve IPv6 entre colchetes; sem tirá-los o literal passava
 * no cadastro e falhava (por DNS) na execução. Ao tirar os colchetes, a forma hexadecimal do
 * mapeado (`::ffff:7f00:1`, que o `URL` produz para `[::ffff:127.0.0.1]`) tem de ser recusada.
 */
describe("literais IPv6 entre colchetes e mapeados em hex (A-C-04)", () => {
  const recusados = [
    "[::1]",
    "[::]",
    "[::ffff:127.0.0.1]",
    "[::ffff:7f00:1]",
    "[::ffff:a00:1]", // 10.0.0.1
    "[::ffff:a9fe:a9fe]", // 169.254.169.254
    "[::ffff:c0a8:101]", // 192.168.1.1
    "[::127.0.0.1]", // compatível com IPv4 (obsoleto)
    "[64:ff9b::7f00:1]", // NAT64 -> 127.0.0.1
    "[fe80::1]",
    "[fd00::1]",
    "[fec0::1]",
    "::ffff:7f00:1",
    "::ffff:a00:1",
  ];
  const URL_COMO_O_CHAMADOR = (h: string) => new URL(`http://${h}/hook`).hostname;

  it.each(recusados)("%s: recusado no cadastro e na execução", async (host) => {
    expect(() => rejectLiteralUnsafeHost(host)).toThrow(UnsafeHostError);
    await expect(resolvePublicHost(host)).rejects.toThrow(UnsafeHostError);
  });

  it("a forma que o URL devolve para [::ffff:127.0.0.1] também é recusada", async () => {
    const h = URL_COMO_O_CHAMADOR("[::ffff:127.0.0.1]");
    expect(() => rejectLiteralUnsafeHost(h)).toThrow(UnsafeHostError);
    await expect(resolvePublicHost(h)).rejects.toThrow(UnsafeHostError);
  });

  it("IPv4 privados continuam recusados no cadastro (10.0.0.1, 169.254.169.254)", () => {
    expect(() => rejectLiteralUnsafeHost("10.0.0.1")).toThrow(UnsafeHostError);
    expect(() => rejectLiteralUnsafeHost("169.254.169.254")).toThrow(UnsafeHostError);
  });

  it("IPv6 público entre colchetes: aceito e devolvido sem colchetes", async () => {
    expect(() => rejectLiteralUnsafeHost("[2001:4860:4860::8888]")).not.toThrow();
    await expect(resolvePublicHost("[2001:4860:4860::8888]")).resolves.toBe("2001:4860:4860::8888");
    await expect(resolvePublicHost("[::ffff:808:808]")).resolves.toBe("::ffff:808:808"); // 8.8.8.8 mapeado
  });
});
