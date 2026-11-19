/* eslint-disable sonarjs/no-hardcoded-ip -- o teste É sobre endereços: IPs literais são a entrada e a saída esperada */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { parseTrustedProxies } from "../../src/common/trusted-proxies.js";

/**
 * F3 do CMIaM, bloco F — `trustProxy` por lista fechada. Duas metades: o parser recusa o que abre
 * a porta, e o Fastify configurado com a lista devolve o cliente REAL atrás do nginx (que ACRESCENTA
 * ao `X-Forwarded-For`) sem aceitar o que um cliente forja à esquerda. A medição com um nginx de
 * verdade está em `docs/` (PROVA), este teste fixa a regra.
 */
describe("parseTrustedProxies", () => {
  it("ausente ou vazio: sem proxy confiável (comportamento de antes)", () => {
    expect(parseTrustedProxies(undefined)).toBe(false);
    expect(parseTrustedProxies("")).toBe(false);
    expect(parseTrustedProxies(" , ,")).toBe(false);
  });

  it("aceita IPv4, IPv6 e CIDR, com espaços", () => {
    expect(parseTrustedProxies("172.18.0.0/16, 10.0.0.5 ,::1,fd00::/8")).toEqual([
      "172.18.0.0/16",
      "10.0.0.5",
      "::1",
      "fd00::/8",
    ]);
  });

  it.each([
    "true",
    "*",
    "2",
    "0.0.0.0/0",
    "::/0",
    "10.0.0.0/33",
    "10.0.0.0/abc",
    "nginx",
    "10.0.0.0/8/9",
    "172.18.0.0/16,true",
  ])("recusa %s (não é lista fechada de IPs/CIDRs)", (valor) => {
    expect(() => parseTrustedProxies(valor)).toThrow(/TRUSTED_PROXIES/);
  });
});

describe("request.ip com a lista fechada", () => {
  async function ipVisto(trustProxy: string[] | false, remoteAddress: string, xff?: string) {
    const app = Fastify({ trustProxy });
    app.get("/ip", async (request) => ({ ip: request.ip }));
    const r = await app.inject({
      method: "GET",
      url: "/ip",
      remoteAddress,
      headers: xff ? { "x-forwarded-for": xff } : {},
    });
    await app.close();
    return (r.json() as { ip: string }).ip;
  }

  const REDE_DO_NGINX = "172.18.0.0/16";

  it("sem a lista, X-Forwarded-For é ignorado: request.ip é o socket (nginx)", async () => {
    expect(await ipVisto(false, "172.18.0.5", "203.0.113.9")).toBe("172.18.0.5");
  });

  it("com a lista, atrás do nginx request.ip é o cliente real", async () => {
    expect(await ipVisto([REDE_DO_NGINX], "172.18.0.5", "203.0.113.9")).toBe("203.0.113.9");
  });

  it("o que o cliente forja à esquerda é ignorado: vale o que o nginx acrescentou", async () => {
    expect(await ipVisto([REDE_DO_NGINX], "172.18.0.5", "1.1.1.1, 203.0.113.9")).toBe(
      "203.0.113.9",
    );
  });

  it("quem conecta DIRETO (fora da lista) não consegue forjar o IP", async () => {
    expect(await ipVisto([REDE_DO_NGINX], "198.51.100.7", "1.1.1.1")).toBe("198.51.100.7");
  });

  it("dois saltos confiáveis (Caddy do host + nginx), ambos na lista, devolvem o cliente real", async () => {
    expect(
      await ipVisto(["172.18.0.0/16", "192.168.3.192"], "172.18.0.5", "203.0.113.9, 192.168.3.192"),
    ).toBe("203.0.113.9");
  });

  it("dois saltos com só um na lista: o IP é o do salto não confiável (dado errado, não forjado)", async () => {
    expect(await ipVisto([REDE_DO_NGINX], "172.18.0.5", "203.0.113.9, 192.168.3.192")).toBe(
      "192.168.3.192",
    );
  });
});
