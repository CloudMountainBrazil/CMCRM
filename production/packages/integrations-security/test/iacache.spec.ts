import {
  createCipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as edSign,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  abrirEnvelopeOffline,
  assinarUsageBatch,
  canonicalJsonDeep,
  derivarChaveDeUso,
  gerarParX25519,
  impressaoDaPublica,
  type ConfigOfflineClara,
} from "../src/index.js";

/** Emissor SIMULADO do CMSaaS, seguindo o desenho §1 à risca — é a fixture do formato. */
const INST = "11111111-1111-4111-8111-111111111111";
const agora = new Date("2026-12-05T12:00:00Z");
const claro: ConfigOfflineClara = {
  provider: "openai",
  model: "gpt-x",
  base_url: "https://api.openai.com",
  api_key: "sk-teste-nao-real",
  task_models: [{ task_type: "briefing", model: "gpt-x" }],
  monthly_budget_billed_usd: 50,
  cycle_start: "2026-12-01T00:00:00Z",
  cycle_end: "2027-01-01T00:00:00Z",
  cycle_billed_at_issue_usd: 10,
  prices_billed_per_1m: { input: 1, output: 2, cache_read: 0.5, cache_write: 1.5 },
};
const diaria = generateKeyPairSync("ed25519");
const diariaSpki = diaria.publicKey.export({ type: "spki", format: "der" }).toString("base64");

function emitir(
  pubInstSpkiB64: string,
  over: Record<string, unknown> = {},
  claroOver: Partial<ConfigOfflineClara> = {},
) {
  const version = (over.version as number) ?? 1;
  const kid = (over.kid as string) ?? "k1";
  const issued = (over.issued_at as string) ?? "2026-12-05T11:00:00Z";
  const eph = generateKeyPairSync("x25519");
  const epkSpki = eph.publicKey.export({ type: "spki", format: "der" });
  const instSpki = Buffer.from(pubInstSpkiB64, "base64");
  const shared = diffieHellman({
    privateKey: eph.privateKey,
    publicKey: createPublicKey({ key: instSpki, format: "der", type: "spki" }),
  });
  const K = Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      Buffer.concat([epkSpki.subarray(12), instSpki.subarray(12)]),
      `cmsaas/offline-config/v1|${INST}|${version}`,
      32,
    ),
  );
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", K, nonce, { authTagLength: 16 });
  c.setAAD(Buffer.from(`${INST}|${kid}|${version}`));
  const ct = Buffer.concat([
    c.update(JSON.stringify({ ...claro, ...claroOver })),
    c.final(),
    c.getAuthTag(),
  ]);
  const envelope = {
    type: "cmsaas.offline_config",
    schema_version: 1,
    installation_id: INST,
    kid,
    version,
    status: "active",
    issued_at: issued,
    expires_at: "2026-12-08T11:00:00Z",
    recipient_fpr: createHash("sha256").update(instSpki).digest("hex"),
    epk: epkSpki.toString("base64"),
    nonce: nonce.toString("base64"),
    ciphertext: ct.toString("base64"),
    ...over,
  };
  const signature = edSign(
    null,
    Buffer.from(canonicalJsonDeep(envelope)),
    diaria.privateKey,
  ).toString("base64");
  return { envelope, signature };
}

function entrada(
  par: ReturnType<typeof gerarParX25519>,
  e: { envelope: unknown; signature: string },
  over: object = {},
) {
  return {
    envelope: e.envelope,
    signatureB64: e.signature,
    installationId: INST,
    publicSpkiB64: par.publicSpkiB64,
    privatePkcs8B64: par.privatePkcs8B64,
    chavePublicaDoKid: (kid: string) => (kid === "k1" ? diariaSpki : null),
    versaoGuardada: 0,
    maiorEmitidoEmMs: null,
    agora,
    ...over,
  };
}

describe("canonicalJsonDeep (vetor de ouro: chave fora de ordem, aninhado e unicode)", () => {
  it("ordena em profundidade e preserva unicode", () => {
    expect(canonicalJsonDeep({ b: 1, a: { z: [{ y: 2, x: "ação ☃" }], c: null } })).toBe(
      '{"a":{"c":null,"z":[{"x":"ação ☃","y":2}]},"b":1}',
    );
  });
});

describe("abrirEnvelopeOffline", () => {
  it("formato FIXADO: epk cru (32 bytes), fpr em maiúsculas ou em base64 são recusados", () => {
    const par = gerarParX25519();
    const spki = Buffer.from(par.publicSpkiB64, "base64");
    const hex = createHash("sha256").update(spki).digest("hex");
    const cru = (e: { envelope: Record<string, unknown> }) =>
      Buffer.from(e.envelope.epk as string, "base64")
        .subarray(12)
        .toString("base64");
    const base = emitir(par.publicSpkiB64);
    const comEpkCru = emitir(par.publicSpkiB64, { epk: cru(base as never) });
    expect(abrirEnvelopeOffline(entrada(par, comEpkCru))).toMatchObject({
      ok: false,
      motivo: "envelope_invalido",
    });
    const maiusculo = emitir(par.publicSpkiB64, { recipient_fpr: hex.toUpperCase() });
    expect(abrirEnvelopeOffline(entrada(par, maiusculo))).toMatchObject({
      ok: false,
      motivo: "destinatario_divergente",
    });
    const emBase64 = emitir(par.publicSpkiB64, {
      recipient_fpr: Buffer.from(hex, "hex").toString("base64"),
    });
    expect(abrirEnvelopeOffline(entrada(par, emBase64))).toMatchObject({
      ok: false,
      motivo: "destinatario_divergente",
    });
  });
  it("abre envelope válido e devolve o claro", () => {
    const par = gerarParX25519();
    const r = abrirEnvelopeOffline(entrada(par, emitir(par.publicSpkiB64)));
    expect(r.ok && !r.revoked && r.config.api_key).toBe("sk-teste-nao-real");
  });
  it("assinatura adulterada: recusa ANTES de decifrar", () => {
    const par = gerarParX25519();
    const e = emitir(par.publicSpkiB64);
    (e.envelope as Record<string, unknown>).expires_at = "2027-01-01T00:00:00Z";
    expect(abrirEnvelopeOffline(entrada(par, e))).toEqual({
      ok: false,
      motivo: "assinatura_invalida",
    });
    // privada trocada nem é tocada: a recusa vem da assinatura, não do AES
    const outra = gerarParX25519();
    expect(
      abrirEnvelopeOffline(entrada(outra, emitir(par.publicSpkiB64, { kid: "k1" }))),
    ).toMatchObject({ ok: false, motivo: "destinatario_divergente" });
  });
  it("kid desconhecido, instalação divergente, sem assinatura", () => {
    const par = gerarParX25519();
    expect(abrirEnvelopeOffline(entrada(par, emitir(par.publicSpkiB64, { kid: "kX" })))).toEqual({
      ok: false,
      motivo: "kid_desconhecido",
    });
    expect(
      abrirEnvelopeOffline(entrada(par, emitir(par.publicSpkiB64), { installationId: "outra" })),
    ).toEqual({ ok: false, motivo: "instalacao_divergente" });
    expect(
      abrirEnvelopeOffline(entrada(par, { ...emitir(par.publicSpkiB64), signature: "" })),
    ).toEqual({ ok: false, motivo: "assinatura_invalida" });
  });
  it("versão monotônica: ≤ guardada é recusada", () => {
    const par = gerarParX25519();
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64, { version: 3 }), { versaoGuardada: 3 }),
      ),
    ).toEqual({ ok: false, motivo: "versao_antiga" });
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64, { version: 4 }), { versaoGuardada: 3 }),
      ).ok,
    ).toBe(true);
  });
  it("relógio voltado: > 5 min antes do maior issued_at visto", () => {
    const par = gerarParX25519();
    const visto = Date.parse("2026-12-05T12:30:00Z");
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64, { version: 2 }), { maiorEmitidoEmMs: visto }),
      ),
    ).toEqual({ ok: false, motivo: "relogio_voltado" });
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64, { version: 2 }), {
          maiorEmitidoEmMs: Date.parse("2026-12-05T12:03:00Z"),
        }),
      ).ok,
    ).toBe(true);
  });
  it("vencido e validade acima de 72 h", () => {
    const par = gerarParX25519();
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64), { agora: new Date("2026-12-08T11:00:01Z") }),
      ),
    ).toEqual({ ok: false, motivo: "fora_da_validade" });
    expect(
      abrirEnvelopeOffline(
        entrada(par, emitir(par.publicSpkiB64, { expires_at: "2026-12-20T00:00:00Z" })),
      ),
    ).toEqual({ ok: false, motivo: "validade_excessiva" });
  });
  it("revoked verificado e com versão maior: devolve revoked sem decifrar", () => {
    const par = gerarParX25519();
    const r = abrirEnvelopeOffline(
      entrada(par, emitir(par.publicSpkiB64, { status: "revoked", version: 9, ciphertext: "" }), {
        versaoGuardada: 2,
      }),
    );
    expect(r).toMatchObject({ ok: true, revoked: true });
  });
  it("AAD amarra versão: ciphertext de outra versão não decifra", () => {
    const par = gerarParX25519();
    const a = emitir(par.publicSpkiB64, { version: 1 });
    const b = emitir(par.publicSpkiB64, {
      version: 2,
      ciphertext: (a.envelope as { ciphertext: string }).ciphertext,
    });
    expect(abrirEnvelopeOffline(entrada(par, b))).toEqual({ ok: false, motivo: "nao_decifra" });
  });
  it("claro sem api_key é conteúdo inválido (o pool nunca desce)", () => {
    const par = gerarParX25519();
    expect(
      abrirEnvelopeOffline(entrada(par, emitir(par.publicSpkiB64, {}, { api_key: "" }))),
    ).toEqual({ ok: false, motivo: "conteudo_invalido" });
  });
});

describe("usage-batch: X-Usage-Signature", () => {
  it("determinística, hex de 64, e depende de chave, instalação e corpo", () => {
    const a = assinarUsageBatch("api-key", INST, "{}");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(assinarUsageBatch("api-key", INST, "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key2", INST, "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key", "x", "{}"));
    expect(a).not.toBe(assinarUsageBatch("api-key", INST, "{ }"));
    expect(derivarChaveDeUso("api-key", INST)).toHaveLength(32);
  });
  it("impressão da pública é sha256 hex da SPKI", () => {
    const par = gerarParX25519();
    expect(impressaoDaPublica(par.publicSpkiB64)).toMatch(/^[0-9a-f]{64}$/);
  });
});
