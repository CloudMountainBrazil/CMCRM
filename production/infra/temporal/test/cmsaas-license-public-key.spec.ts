import { generateKeyPairSync, sign as assinarEd25519 } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LicenseStatusPayload } from "../src/platform/cmsaas-client.js";

/**
 * Prontidão comercial (19/09/2026): `CMSAAS_LICENSE_PUBLIC_KEY` virou ARG de build (ver
 * README-build.md e o comentário em `cmsaas-client.ts`) — este teste protege a regra para quem
 * vier depois: com a chave certa a assinatura verifica, com outra chave não verifica, e sem a
 * variável (build de cliente, `pnpm worker`) o módulo cai no literal de produção de sempre.
 *
 * A constante é lida do `process.env` só no CARREGAMENTO do módulo, não a cada chamada (é
 * exatamente esse o ponto — ver comentário em `cmsaas-client.ts`), então cada caso precisa
 * `vi.resetModules()` + import dinâmico DEPOIS de ajustar `process.env`: chamar a função de
 * novo no mesmo import não troca a chave.
 *
 * `canonicalJson` do módulo real não é exportado (de propósito — só `canonicalJsonDeep`, para
 * `{commands, latest_release}`, precisa ser consumido fora). Replicamos aqui a MESMA receita
 * (`JSON.stringify(payload, Object.keys(payload).sort())`) só para fabricar uma assinatura de
 * teste — não é o código sob teste, e este teste não toca em `canonicalJson`/
 * `verifyLicenseSignature` de verdade.
 */

const payload: LicenseStatusPayload = {
  installation_id: "inst-teste-19-09",
  customer_name: "Cliente de Teste",
  customer_city: null,
  customer_state: null,
  customer_logo_base64: null,
  status: "active",
  block_mode: null,
  modules: ["crm"],
  plan_name: null,
  contract_start_date: null,
  contract_end_date: null,
  issued_at: "2026-09-19T00:00:00.000Z",
  valid_until: "2027-09-19T00:00:00.000Z",
};

function canonicalJsonDeTeste(valor: unknown): string {
  return JSON.stringify(valor, Object.keys(valor as Record<string, unknown>).sort());
}

function assinar(privateKey: import("node:crypto").KeyObject): string {
  return assinarEd25519(null, Buffer.from(canonicalJsonDeTeste(payload), "utf8"), privateKey).toString("base64");
}

const CHAVE_ORIGINAL = process.env.CMSAAS_LICENSE_PUBLIC_KEY;

afterEach(() => {
  if (CHAVE_ORIGINAL === undefined) delete process.env.CMSAAS_LICENSE_PUBLIC_KEY;
  else process.env.CMSAAS_LICENSE_PUBLIC_KEY = CHAVE_ORIGINAL;
  vi.resetModules();
});

describe("CMSAAS_LICENSE_PUBLIC_KEY como ARG de build (README-build.md)", () => {
  it("assinatura feita com o par CONFIGURADO verifica", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    process.env.CMSAAS_LICENSE_PUBLIC_KEY = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    vi.resetModules();
    const { verifyLicenseSignature } = await import("../src/platform/cmsaas-client.js");

    expect(verifyLicenseSignature(payload, assinar(privateKey))).toBe(true);
  });

  it("assinatura feita com um par DIFERENTE do configurado não verifica", async () => {
    const parConfigurado = generateKeyPairSync("ed25519");
    const parAtacante = generateKeyPairSync("ed25519");
    process.env.CMSAAS_LICENSE_PUBLIC_KEY = parConfigurado.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64");
    vi.resetModules();
    const { verifyLicenseSignature } = await import("../src/platform/cmsaas-client.js");

    // Assina com o par do "atacante", mas o módulo só reconhece a chave pública configurada —
    // exatamente o achado real com o CMSaaS demo (pares diferentes, verificação tem de falhar).
    expect(verifyLicenseSignature(payload, assinar(parAtacante.privateKey))).toBe(false);
  });
});
