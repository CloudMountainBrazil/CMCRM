import { generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalJsonDeep,
  hashDoKeyset,
  verificarLicencaComLog,
  type EstadoDoKeyset,
  type KeysetDeLicenca,
} from "../src/platform/cmsaas-client.js";

const AGORA = new Date("2026-12-10T12:00:00.000Z");
const DIA = 86_400_000;
const iso = (d: number) => new Date(AGORA.getTime() + d).toISOString();

function par() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { priv: privateKey as KeyObject, spki: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
}
const diaria = par();
const outra = par();
const ks: KeysetDeLicenca = {
  type: "cmsaas.license_keyset",
  schema_version: 1,
  version: 1,
  issued_at: iso(-60_000),
  root_kid: "raiz-1",
  license_public_keys: [{ kid: "kd-1", public_key_spki_b64: diaria.spki, status: "active", not_before: iso(-DIA), accept_until: null }],
};
const estado: EstadoDoKeyset = { tipo: "aplicado", keyset: ks, hash: hashDoKeyset(ks) };
const ctx = { estado, agora: AGORA };
const assinar = (p: { priv: KeyObject }, d: unknown) => edSign(null, Buffer.from(canonicalJsonDeep(d), "utf8"), p.priv).toString("base64");
const lic = (kid: string) => ({ status: "active", kid }) as never;

function coletor() {
  const linhas: Array<{ obj: Record<string, unknown>; msg: string }> = [];
  return { linhas, warn: (obj: Record<string, unknown>, msg: string) => void linhas.push({ obj, msg }) };
}

describe("verificarLicencaComLog", () => {
  it("sucesso: true e nenhuma linha warn", () => {
    const log = coletor();
    const p = lic("kd-1");
    expect(verificarLicencaComLog(p, assinar(diaria, p), log, ctx)).toBe(true);
    expect(log.linhas).toHaveLength(0);
  });

  it("assinatura de outra chave: 1 linha com motivo e só ids de kid", () => {
    const log = coletor();
    const p = lic("kd-1");
    const sig = assinar(outra, p);
    expect(verificarLicencaComLog(p, sig, log, ctx)).toBe(false);
    expect(log.linhas).toHaveLength(1);
    expect(log.linhas[0].obj).toEqual({ motivo: "assinatura_nao_confere", kid_esperado: "kd-1", kid_assinatura: "kd-1" });
    const texto = JSON.stringify(log.linhas[0]);
    expect(texto).not.toContain(diaria.spki);
    expect(texto).not.toContain(sig);
  });

  it("kid fora do keyset: motivo kid_nao_listado", () => {
    const log = coletor();
    const p = lic("kd-9");
    expect(verificarLicencaComLog(p, assinar(diaria, p), log, ctx)).toBe(false);
    expect(log.linhas).toHaveLength(1);
    expect(log.linhas[0].obj).toMatchObject({ motivo: "kid_nao_listado", kid_esperado: "kd-1", kid_assinatura: "kd-9" });
  });

  it("sem keyset e sem kid: esperado=legada, motivo assinatura_nao_confere", () => {
    const log = coletor();
    const p = { status: "active" } as never;
    expect(verificarLicencaComLog(p, assinar(outra, p), log, { estado: { tipo: "nenhum" }, agora: AGORA, legada: diaria.spki })).toBe(false);
    expect(log.linhas[0].obj).toEqual({ motivo: "assinatura_nao_confere", kid_esperado: "legada", kid_assinatura: null });
  });
});
