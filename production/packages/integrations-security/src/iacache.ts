import { createHmac, hkdfSync } from "node:crypto";

/**
 * O que sobrou do IAcache (D17) depois de o modo offline ser desligado (dono, 22/12/2026): o JSON
 * canônico usado na verificação das assinaturas do CMSaaS e a assinatura do `usage-batch`, que
 * ainda presta contas do uso feito ANTES do desligamento. Só `node:crypto`.
 */

/** Canonical JSON profundo — precisa bater byte a byte com `canonicalJsonDeep` do CMSaaS (licenseSigning.ts:180-198). */
export function canonicalJsonDeep(value: unknown): string {
  const ordenar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ordenar);
    if (v !== null && typeof v === "object") {
      const saida: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        saida[k] = ordenar((v as Record<string, unknown>)[k]);
      }
      return saida;
    }
    return v;
  };
  return JSON.stringify(ordenar(value));
}

/** K_uso = HKDF-SHA256(api_key_crua, salt=installation_id, info="cmsaas/usage-batch/v1", 32) — §3. */
export function derivarChaveDeUso(apiKey: string, installationId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(apiKey, "utf8"),
      Buffer.from(installationId, "utf8"),
      "cmsaas/usage-batch/v1",
      32,
    ),
  );
}

/** X-Usage-Signature: HMAC-SHA256 hex do corpo CRU com K_uso. */
export function assinarUsageBatch(
  apiKey: string,
  installationId: string,
  corpoCru: string,
): string {
  return createHmac("sha256", derivarChaveDeUso(apiKey, installationId))
    .update(corpoCru)
    .digest("hex");
}
