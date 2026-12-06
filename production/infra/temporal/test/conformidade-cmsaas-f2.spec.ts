import { createHash, sign as edSign, createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { abrirEnvelopeOffline, assinarUsageBatch, canonicalJsonDeep as canonicalDoReceptor } from "integrations-security";
import {
  avaliarKeyset,
  canonicalJsonDeep,
  verifyCommandsSignature,
  verifyLicenseSignature,
  type EstadoDoKeyset,
  type LicenseStatusPayload,
} from "../src/platform/cmsaas-client.js";

/**
 * Conformidade com as fixtures OFICIAIS do CMSaaS (Fase 2, forge/main 544736e), em
 * test/fixtures/cmsaas-f2/. Só chaves de TESTE. As raízes entram pelo parâmetro `raizes` de
 * `avaliarKeyset` (o ponto de configuração), nunca por build.
 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/cmsaas-f2");
const ler = (f: string) => JSON.parse(readFileSync(path.join(dir, f), "utf8"));
const vetores = ler("vectors-canonical-json-deep-v1.json");
const hb = ler("heartbeat-keyset-v1.json");
const off = ler("offline-config-v1.json");

describe("conformidade CMSaaS Fase 2", () => {
  it("(1) canonicalJsonDeep reproduz bytes, hash e assinatura dos vetores (cliente e receptor)", () => {
    for (const v of vetores.vetores) {
      expect(canonicalJsonDeep(v.entrada), v.nome).toBe(v.canonico);
      expect(canonicalDoReceptor(v.entrada), v.nome).toBe(v.canonico);
    }
    const a = vetores.assinatura;
    expect(Buffer.from(canonicalJsonDeep(JSON.parse(a.texto))).toString("utf8")).toBe(a.texto);
    expect(createHash("sha256").update(a.texto, "utf8").digest("hex")).toBe(a.sha256);
    const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(a.seed_hex, "hex")]);
    const sig = edSign(null, Buffer.from(a.texto, "utf8"), createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }));
    expect(sig.toString("base64")).toBe(a.signature_b64);
  });

  it("(2) keyset da raiz de teste; licença e comandos verificam pelo kid", () => {
    const r = hb.response;
    const agora = new Date("2026-12-05T13:00:00.000Z");
    const d = avaliarKeyset({ keyset: r.license_keyset, signatureB64: r.license_keyset_signature, raizes: [hb.root.public_spki_b64], atual: null, agora });
    expect(d.aplicar).toBe(true);
    if (!d.aplicar) return;
    const estado: EstadoDoKeyset = { tipo: "aplicado", keyset: d.keyset, hash: d.hash };
    const ctx = { estado, agora };
    expect(verifyLicenseSignature(r.license as LicenseStatusPayload, r.signature, ctx)).toBe(true);
    expect(verifyCommandsSignature(r.commands, r.latest_release, r.commands_signature_v2, r.signing_kid, ctx)).toBe(true);
    // negativos: comando adulterado, kid trocado e raiz errada
    expect(verifyCommandsSignature([{ ...r.commands[0], type: "apply_update" }], r.latest_release, r.commands_signature_v2, r.signing_kid, ctx)).toBe(false);
    expect(verifyLicenseSignature({ ...r.license, kid: "kid-outro" }, r.signature, ctx)).toBe(false);
    const errada = avaliarKeyset({ keyset: r.license_keyset, signatureB64: r.license_keyset_signature, raizes: [hb.daily.public_spki_b64], atual: null, agora });
    expect(errada.aplicar).toBe(false);
  });

  const agora = new Date("2026-12-05T13:00:00.000Z");
  const abrir = (c: { offline_config: unknown; offline_config_signature: string }, versaoGuardada: number, quando = agora) =>
    abrirEnvelopeOffline({
      envelope: c.offline_config,
      signatureB64: c.offline_config_signature,
      installationId: "inst_fixture",
      publicSpkiB64: off.inst_public_spki_b64,
      privatePkcs8B64: off.inst_private_pkcs8_b64,
      chavePublicaDoKid: (kid) => (kid === "kid-fixture" ? off.daily_public_spki_b64 : null),
      versaoGuardada,
      maiorEmitidoEmMs: null,
      agora: quando,
    });

  it("(3) envelope: decifra o válido; recusa revogado como revogação, versão antiga, vencido e adulterado", () => {
    const ok = abrir(off.valido, 2);
    expect(ok.ok && !ok.revoked && ok.config).toEqual(off.plain);
    const rev = abrir(off.revogado, 3);
    expect(rev.ok && rev.revoked).toBe(true);
    expect(abrir(off.antigo, 3)).toEqual({ ok: false, motivo: "versao_antiga" });
    expect(abrir(off.valido, 2, new Date("2026-12-09T00:00:00.000Z"))).toEqual({ ok: false, motivo: "fora_da_validade" });
    const adulterado = { ...off.valido, offline_config: { ...off.valido.offline_config, kid: "outro" } };
    expect(abrir(adulterado, 2)).toMatchObject({ ok: false });
  });

  it("(4) X-Usage-Signature do lote é o da fixture", () => {
    const u = off.usage;
    expect(assinarUsageBatch(u.api_key, "inst_fixture", u.raw_body)).toBe(u.x_usage_signature);
    const itens = (JSON.parse(u.raw_body).items as Array<{ item_id: string }>).slice().sort((a, b) => (a.item_id < b.item_id ? -1 : 1));
    expect(createHash("sha256").update(canonicalJsonDeep(itens)).digest("hex")).toBe(u.items_sha256);
  });
});
