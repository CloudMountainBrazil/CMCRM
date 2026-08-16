// Os IPs abaixo SAO o alvo do teste (allowlist SSRF de host-guard.ts) — nao sao endpoint
// hardcoded que deveria vir de config; mesma exceção documentada em host-guard.ts.
/* eslint-disable sonarjs/no-hardcoded-ip */
import { describe, expect, it } from "vitest";
import { resolvePublicHost, UnsafeHostError } from "../src/host-guard.js";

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
