import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  createDecipheriv,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";

/**
 * IAcache (D17, obra CMSaaS Fase 2) — lado do CLIENTE do envelope `offline-config` e do
 * `usage-batch`. Protocolo FIXADO em `desenho-iacache-keyset.md` §1-3 (revisado pela SEGINFO em
 * 05/12/2026); o servidor é implementado em paralelo pelo CMSaaS. Só `node:crypto`.
 *
 * Este arquivo é puro (sem banco, sem rede): recebe bytes e devolve veredito. A persistência
 * (versão monotônica, relógio protegido, privada cifrada) é de `packages/db/src/iacache.ts`.
 *
 * Pontos de contrato que o desenho deixa abertos e que este código ASSUME (a confirmar com o
 * CMSaaS; ver docs/tecnico):
 *  - `epk` e a pública da instalação: SPKI DER em base64 (aceita também os 32 bytes crus);
 *  - `nonce`: 12 bytes em base64; `ciphertext`: base64 de ciphertext‖tag (tag GCM de 16 bytes);
 *  - `recipient_fpr`: SHA-256 da SPKI da instalação, em hex minúsculo (aceita base64 também);
 *  - `task_models`: lista de `{ task_type, model, provider? }`.
 */

export const OFFLINE_MAX_VALIDITY_MS = 72 * 3600 * 1000;
/** Tolerância de relógio do desenho (§1 "Relógio voltado"): 5 minutos. */
export const OFFLINE_CLOCK_SKEW_MS = 5 * 60 * 1000;

const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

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

export interface ParX25519 {
  /** SPKI DER em base64 — vai no heartbeat como `iacache_public_key`. */
  publicSpkiB64: string;
  /** PKCS8 DER em base64 — SEMPRE cifrar com `encryptSecret` antes de gravar. */
  privatePkcs8B64: string;
}

export function gerarParX25519(): ParX25519 {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicSpkiB64: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privatePkcs8B64: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

/** Impressão SHA-256 (hex) da SPKI — a que o admin confere no CMSaaS (SEGINFO R3). */
export function impressaoDaPublica(publicSpkiB64: string): string {
  return createHash("sha256").update(Buffer.from(publicSpkiB64, "base64")).digest("hex");
}

export interface EnvelopeOffline {
  type: "cmsaas.offline_config";
  schema_version: 1;
  installation_id: string;
  kid: string;
  version: number;
  status: "active" | "revoked";
  issued_at: string;
  expires_at: string;
  recipient_fpr: string;
  epk: string;
  nonce: string;
  ciphertext: string;
}

export interface PrecosFaturados {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface ConfigOfflineClara {
  provider: string;
  model: string;
  base_url: string;
  api_key: string;
  task_models: Array<{ task_type: string; model: string; provider?: string }>;
  monthly_budget_billed_usd: number;
  cycle_start: string;
  cycle_end: string;
  cycle_billed_at_issue_usd: number;
  prices_billed_per_1m: PrecosFaturados;
}

export type MotivoDeRecusa =
  | "envelope_invalido"
  | "instalacao_divergente"
  | "assinatura_invalida"
  | "kid_desconhecido"
  | "destinatario_divergente"
  | "versao_antiga"
  | "relogio_voltado"
  | "fora_da_validade"
  | "validade_excessiva"
  | "nao_decifra"
  | "conteudo_invalido";

export type ResultadoDoEnvelope =
  | { ok: true; revoked: false; envelope: EnvelopeOffline; config: ConfigOfflineClara }
  | { ok: true; revoked: true; envelope: EnvelopeOffline }
  | { ok: false; motivo: MotivoDeRecusa };

export interface EntradaDoEnvelope {
  envelope: unknown;
  signatureB64: string | undefined;
  installationId: string;
  /** SPKI da pública desta instalação (a que foi ao heartbeat). */
  publicSpkiB64: string;
  /** PKCS8 da privada, já decifrada do repouso. */
  privatePkcs8B64: string;
  /** Devolve a SPKI (base64) que verifica o `kid`, ou null. Nunca a raiz de keyset (D18). */
  chavePublicaDoKid: (kid: string) => string | null;
  /** Maior `version` já aceita (0 se nenhuma). */
  versaoGuardada: number;
  /** Maior `issued_at` já visto (ms), ou null. */
  maiorEmitidoEmMs: number | null;
  agora: Date;
}

function ehTextoNaoVazio(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function lerEnvelope(bruto: unknown): EnvelopeOffline | null {
  if (bruto === null || typeof bruto !== "object") return null;
  const e = bruto as Record<string, unknown>;
  if (e.type !== "cmsaas.offline_config" || e.schema_version !== 1) return null;
  if (e.status !== "active" && e.status !== "revoked") return null;
  if (!Number.isInteger(e.version) || (e.version as number) < 1) return null;
  // Envelope revogado não carrega claro: só os campos de identidade/tempo são exigidos.
  const exigidos =
    e.status === "active"
      ? [
          "installation_id",
          "kid",
          "issued_at",
          "expires_at",
          "recipient_fpr",
          "epk",
          "nonce",
          "ciphertext",
        ]
      : ["installation_id", "kid", "issued_at", "expires_at"];
  for (const c of exigidos) {
    if (!ehTextoNaoVazio(e[c])) return null;
  }
  if (
    Number.isNaN(Date.parse(e.issued_at as string)) ||
    Number.isNaN(Date.parse(e.expires_at as string))
  )
    return null;
  return e as unknown as EnvelopeOffline;
}

function bytesDaPublica(b64: string): Buffer | null {
  const b = Buffer.from(b64, "base64");
  if (b.length === 32) return b;
  if (b.length === 44 && b.subarray(0, 12).equals(X25519_SPKI_PREFIX)) return b.subarray(12);
  return null;
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function validarClaro(bruto: unknown): ConfigOfflineClara | null {
  if (bruto === null || typeof bruto !== "object") return null;
  const c = bruto as Record<string, unknown>;
  for (const k of ["provider", "model", "base_url", "api_key", "cycle_start", "cycle_end"]) {
    if (!ehTextoNaoVazio(c[k])) return null;
  }
  for (const k of ["monthly_budget_billed_usd", "cycle_billed_at_issue_usd"]) {
    if (typeof c[k] !== "number" || !Number.isFinite(c[k]) || (c[k] as number) < 0) return null;
  }
  const p = c.prices_billed_per_1m as Record<string, unknown> | undefined;
  if (!p || typeof p !== "object") return null;
  for (const k of ["input", "output", "cache_read", "cache_write"]) {
    if (typeof p[k] !== "number" || !Number.isFinite(p[k]) || (p[k] as number) < 0) return null;
  }
  const tm = c.task_models;
  if (!Array.isArray(tm)) return null;
  for (const t of tm) {
    if (
      !t ||
      typeof t !== "object" ||
      !ehTextoNaoVazio((t as Record<string, unknown>).task_type) ||
      !ehTextoNaoVazio((t as Record<string, unknown>).model)
    )
      return null;
  }
  return c as unknown as ConfigOfflineClara;
}

/**
 * Recebe o envelope: ordem OBRIGATÓRIA (§1) — estrutura → instalação → assinatura Ed25519 do
 * `kid` sobre `canonicalJsonDeep(envelope)` → versão/relógio/validade → destinatário → SÓ ENTÃO
 * decifra. Nada é decifrado de envelope não verificado.
 */
export function abrirEnvelopeOffline(entrada: EntradaDoEnvelope): ResultadoDoEnvelope {
  const env = lerEnvelope(entrada.envelope);
  if (!env) return { ok: false, motivo: "envelope_invalido" };
  if (env.installation_id !== entrada.installationId)
    return { ok: false, motivo: "instalacao_divergente" };

  const spkiDoKid = entrada.chavePublicaDoKid(env.kid);
  if (!spkiDoKid) return { ok: false, motivo: "kid_desconhecido" };
  if (!entrada.signatureB64) return { ok: false, motivo: "assinatura_invalida" };
  try {
    const pub = createPublicKey({
      key: Buffer.from(spkiDoKid, "base64"),
      format: "der",
      type: "spki",
    });
    const dados = Buffer.from(canonicalJsonDeep(env), "utf8");
    if (!cryptoVerify(null, dados, pub, Buffer.from(entrada.signatureB64, "base64"))) {
      return { ok: false, motivo: "assinatura_invalida" };
    }
  } catch {
    return { ok: false, motivo: "assinatura_invalida" };
  }

  // Versão monotônica: instalação recusa ≤ guardada.
  if (env.version <= entrada.versaoGuardada) return { ok: false, motivo: "versao_antiga" };

  const agoraMs = entrada.agora.getTime();
  const emitidoMs = Date.parse(env.issued_at);
  const expiraMs = Date.parse(env.expires_at);
  // Relógio voltado: o guardado maior issued_at; recusa se o relógio local está > 5 min antes dele.
  const referencia = Math.max(entrada.maiorEmitidoEmMs ?? 0, emitidoMs);
  if (agoraMs < referencia - OFFLINE_CLOCK_SKEW_MS) return { ok: false, motivo: "relogio_voltado" };

  if (env.status === "revoked") return { ok: true, revoked: true, envelope: env };

  if (expiraMs - emitidoMs > OFFLINE_MAX_VALIDITY_MS + OFFLINE_CLOCK_SKEW_MS)
    return { ok: false, motivo: "validade_excessiva" };
  if (agoraMs >= expiraMs) return { ok: false, motivo: "fora_da_validade" };

  // Destinatário: o envelope foi cifrado para a pública que ESTA instalação mandou.
  const fprHex = impressaoDaPublica(entrada.publicSpkiB64);
  const fprB64 = Buffer.from(fprHex, "hex").toString("base64");
  if (!iguais(env.recipient_fpr.toLowerCase(), fprHex) && !iguais(env.recipient_fpr, fprB64)) {
    return { ok: false, motivo: "destinatario_divergente" };
  }

  try {
    const epkRaw = bytesDaPublica(env.epk);
    const instRaw = bytesDaPublica(entrada.publicSpkiB64);
    if (!epkRaw || !instRaw) return { ok: false, motivo: "envelope_invalido" };
    const epkKey = createPublicKey({
      key: Buffer.concat([X25519_SPKI_PREFIX, epkRaw]),
      format: "der",
      type: "spki",
    });
    const priv = createPrivateKey({
      key: Buffer.from(entrada.privatePkcs8B64, "base64"),
      format: "der",
      type: "pkcs8",
    });
    const shared = diffieHellman({ privateKey: priv, publicKey: epkKey });
    const chave = Buffer.from(
      hkdfSync(
        "sha256",
        shared,
        Buffer.concat([epkRaw, instRaw]),
        `cmsaas/offline-config/v1|${env.installation_id}|${env.version}`,
        32,
      ),
    );
    const nonce = Buffer.from(env.nonce, "base64");
    const bruto = Buffer.from(env.ciphertext, "base64");
    if (nonce.length !== 12 || bruto.length < 17) return { ok: false, motivo: "envelope_invalido" };
    const decipher = createDecipheriv("aes-256-gcm", chave, nonce, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(`${env.installation_id}|${env.kid}|${env.version}`, "utf8"));
    decipher.setAuthTag(bruto.subarray(bruto.length - 16));
    const claro = Buffer.concat([
      decipher.update(bruto.subarray(0, bruto.length - 16)),
      decipher.final(),
    ]).toString("utf8");
    const config = validarClaro(JSON.parse(claro));
    if (!config) return { ok: false, motivo: "conteudo_invalido" };
    return { ok: true, revoked: false, envelope: env, config };
  } catch {
    return { ok: false, motivo: "nao_decifra" };
  }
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
