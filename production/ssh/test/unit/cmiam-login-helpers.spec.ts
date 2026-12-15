import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  lerConfigDoAmbiente,
  organizacaoLigada,
} from "../../src/modules/cmiam-login/cmiam-login.config.js";
import {
  cookieDaTransacao,
  cookieDaTransacaoApagado,
  lerCookieDaTransacao,
  returnToSeguro,
} from "../../src/modules/cmiam-login/cmiam-login.service.js";

/**
 * F3 do CMIaM, M3-1 — as peças puras do login único: configuração do ambiente, cookie manual
 * `__Host-cmiam_tx` e o `return_to` (sem banco, sem rede).
 */
const PINO = "sha256/VIG3C7ADbFyP9jVbFJjNcBRNlgx5iHqjicIEiMzKnlg=";
const BINDING = "A".repeat(43);

describe("configuração do login único (ambiente)", () => {
  let dir: string;
  let chave: string;
  let ca: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "m31-cfg-"));
    chave = path.join(dir, "client.key");
    ca = path.join(dir, "ca.pem");
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(chave, privateKey.export({ type: "pkcs8", format: "pem" }));
    writeFileSync(ca, "-----BEGIN CERTIFICATE-----\nteste\n-----END CERTIFICATE-----\n");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const completo = (): NodeJS.ProcessEnv => ({
    CMIAM_ISSUER: "https://iam.cliente.example/",
    CMIAM_AUTHORIZATION_ENDPOINT: "https://iam.cliente.example/oidc/authorize",
    CMIAM_BACKCHANNEL_BASE_URL: "https://10.0.0.10:8443/",
    CMIAM_TLS_CA_FILE: ca,
    CMIAM_TLS_SPKI_PINS: PINO,
    CMIAM_CLIENT_ID: "cmcrm",
    CMIAM_CLIENT_KEY_ID: "cmcrm-client-1",
    CMIAM_REDIRECT_URI: "https://crm.cliente.example/auth/cmiam/retorno",
    CMIAM_CLIENT_KEY_FILE: chave,
    CMIAM_BOUND_ORG: "11111111-1111-4111-8111-111111111111",
  });

  it("nenhuma variável definida = não configurado (null), o caso de toda instalação em local", () => {
    expect(lerConfigDoAmbiente({})).toBeNull();
    expect(lerConfigDoAmbiente({ CMIAM_ISSUER: "  " })).toBeNull();
  });

  it("configuração completa: URLs sem barra final, pinos normalizados, chave carregada", () => {
    const cfg = lerConfigDoAmbiente(completo())!;
    expect(cfg.issuer).toBe("https://iam.cliente.example");
    expect(cfg.baseUrl).toBe("https://10.0.0.10:8443");
    expect(cfg.pins).toEqual(["VIG3C7ADbFyP9jVbFJjNcBRNlgx5iHqjicIEiMzKnlg"]);
    expect(cfg.clientKey.kid).toBe("cmcrm-client-1");
    expect(cfg.clientKey.privateKey.asymmetricKeyType).toBe("ed25519");
    expect(cfg.boundOrg).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("pino em base64 padrão com `=` (como o openssl e a borda de dev o imprimem) é convertido", () => {
    const padrao = "sha256/4v81tJ1tnCCXQJ6lnklmLWb2WsydsehQBMAC73L2iWc=";
    expect(lerConfigDoAmbiente({ ...completo(), CMIAM_TLS_SPKI_PINS: padrao })!.pins).toEqual([
      "4v81tJ1tnCCXQJ6lnklmLWb2WsydsehQBMAC73L2iWc",
    ]);
    const comMais = "sha256/ab+d/fghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ=";
    expect(lerConfigDoAmbiente({ ...completo(), CMIAM_TLS_SPKI_PINS: comMais })!.pins).toEqual([
      "ab-d_fghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ",
    ]);
  });

  it("configuração parcial lança com os NOMES que faltam e nunca com valores", () => {
    const env = completo();
    delete env.CMIAM_TLS_SPKI_PINS;
    delete env.CMIAM_CLIENT_KEY_ID;
    let erro: Error | undefined;
    try {
      lerConfigDoAmbiente(env);
    } catch (e) {
      erro = e as Error;
    }
    expect(erro?.message).toContain("CMIAM_TLS_SPKI_PINS");
    expect(erro?.message).toContain("CMIAM_CLIENT_KEY_ID");
    expect(erro?.message).not.toContain("iam.cliente.example");
    expect(erro?.message).not.toContain(chave);
  });

  it("pino fora do formato, mais de dois pinos, chave e CA ilegíveis: recusados sem exibir conteúdo", () => {
    expect(() =>
      lerConfigDoAmbiente({ ...completo(), CMIAM_TLS_SPKI_PINS: "sha256/curto" }),
    ).toThrow();
    const tres = [PINO, PINO, PINO].join(",");
    expect(() => lerConfigDoAmbiente({ ...completo(), CMIAM_TLS_SPKI_PINS: tres })).toThrow(
      /um ou dois/,
    );
    expect(() => lerConfigDoAmbiente({ ...completo(), CMIAM_CLIENT_KEY_FILE: ca })).toThrow(
      /CMIAM_CLIENT_KEY_FILE/,
    );
    expect(() =>
      lerConfigDoAmbiente({ ...completo(), CMIAM_TLS_CA_FILE: path.join(dir, "nao-existe") }),
    ).toThrow(/CMIAM_TLS_CA_FILE/);
  });

  it("organizacaoLigada lê só CMIAM_BOUND_ORG", () => {
    expect(organizacaoLigada({})).toBeNull();
    expect(organizacaoLigada({ CMIAM_BOUND_ORG: " abc " })).toBe("abc");
  });
});

describe("cookie __Host-cmiam_tx (manual)", () => {
  it("Set-Cookie leva os atributos do __Host-: Secure, HttpOnly, Strict, Path=/, 600 s, sem Domain", () => {
    const c = cookieDaTransacao(BINDING);
    expect(c.startsWith(`__Host-cmiam_tx=${BINDING};`)).toBe(true);
    for (const a of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=600"]) {
      expect(c).toContain(a);
    }
    expect(c).not.toMatch(/Domain/i);
    expect(cookieDaTransacaoApagado()).toMatch(
      /^__Host-cmiam_tx=; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
    );
  });

  it("leitura: acha o cookie entre outros, recusa formato errado e cookie duplicado", () => {
    expect(lerCookieDaTransacao(`a=1; __Host-cmiam_tx=${BINDING}; b=2`)).toBe(BINDING);
    expect(lerCookieDaTransacao([`a=1`, `__Host-cmiam_tx=${BINDING}`])).toBe(BINDING);
    expect(lerCookieDaTransacao(undefined)).toBeNull();
    expect(lerCookieDaTransacao("")).toBeNull();
    expect(lerCookieDaTransacao("a=1")).toBeNull();
    expect(lerCookieDaTransacao("__Host-cmiam_tx=curto")).toBeNull();
    expect(lerCookieDaTransacao(`__Host-cmiam_tx=${"A".repeat(44)}`)).toBeNull();
    // Cookie com nome parecido não vale.
    expect(lerCookieDaTransacao(`cmiam_tx=${BINDING}; x__Host-cmiam_tx=${BINDING}`)).toBeNull();
    // Dois valores com o mesmo nome: ambíguo, vale como ausente.
    expect(
      lerCookieDaTransacao(`__Host-cmiam_tx=${BINDING}; __Host-cmiam_tx=${"B".repeat(43)}`),
    ).toBeNull();
  });
});

describe("return_to", () => {
  it("só caminho relativo; qualquer outra coisa vira /", () => {
    expect(returnToSeguro("/app")).toBe("/app");
    expect(returnToSeguro("/app/x?y=1#z")).toBe("/app/x?y=1#z");
    for (const ruim of [
      undefined,
      null,
      42,
      "",
      "app",
      "//evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "/a\\b",
      "/a\nb",
      "/a\u0000b",
      `/${"x".repeat(600)}`,
    ]) {
      expect(returnToSeguro(ruim), String(ruim)).toBe("/");
    }
  });
});
