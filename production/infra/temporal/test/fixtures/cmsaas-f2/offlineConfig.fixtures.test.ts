// IAcache (D17): FIXTURES do formato para os produtos copiarem (CMPCP, CMCRM, CMSRM). Arquivo AUTOCONTIDO: so
// node:crypto e vitest, sem importar nada do CMSaaS. Chaves de TESTE publicas, sem valor; a "api_key" abaixo
// e um literal de fixture. Gerado por server/utils/offlineConfig.ts com efemera e nonce fixos (Ed25519 e
// deterministico), logo os bytes sao estaveis.
// Formato fixado (decisao do master, 05/12/2026):
//  - ciphertext = base64(cifrado || tag GCM de 16 bytes ANEXADA); nonce 12 bytes base64; epk = SPKI DER base64
//  - recipient_fpr = SHA-256 da SPKI da instalacao, HEX minusculo
//  - K = HKDF-SHA256(ECDH, salt = epk_raw(32) || inst_pub_raw(32), info = "cmsaas/offline-config/v1|"+installation_id+"|"+version, 32)
//  - AAD = installation_id|kid|version; assinatura Ed25519 da chave DIARIA sobre canonicalJsonDeep(envelope)
//  - task_models[] = {task_type, model, provider?}
//  - usage-batch: X-Usage-Signature = HMAC-SHA256 hex do corpo cru com K_uso = HKDF(api_key, salt = installation_id, info "cmsaas/usage-batch/v1")
import { describe, it, expect } from "vitest";
import crypto from "crypto";

const FIXTURE = {
  "inst_private_pkcs8_b64": "MC4CAQAwBQYDK2VuBCIEIAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH",
  "inst_public_spki_b64": "MCowBQYDK2VuAyEAE75P6uryBMf9M1j8nAByGIHRdCeBKCJ+xnTzf3/pe20=",
  "daily_public_spki_b64": "MCowBQYDK2VwAyEAbnoc3Smwt4/ROvTFWY/v9O8qlxZuPKby5Pv8zYBQW/E=",
  "plain": {
    "provider": "openai",
    "model": "gpt-fixture",
    "base_url": "https://api.openai.com",
    "api_key": "sk-FIXTURE-NAO-E-CHAVE-REAL",
    "task_models": [
      {
        "task_type": "generate-json",
        "model": "gpt-fixture"
      }
    ],
    "monthly_budget_billed_usd": 100,
    "cycle_start": "2026-12-01T00:00:00.000Z",
    "cycle_end": "2027-01-01T00:00:00.000Z",
    "cycle_billed_at_issue_usd": 12.5,
    "prices_billed_per_1m": {
      "input": 3,
      "output": 15,
      "cache_read": 0.3,
      "cache_write": 3.75
    }
  },
  "valido": {
    "offline_config": {
      "type": "cmsaas.offline_config",
      "schema_version": 1,
      "installation_id": "inst_fixture",
      "kid": "kid-fixture",
      "version": 3,
      "status": "active",
      "issued_at": "2026-12-05T12:00:00.000Z",
      "expires_at": "2026-12-08T12:00:00.000Z",
      "recipient_fpr": "a68cc9b0d0a30cd363f4189bb01e09375b182d8180c43b673fad018d69a42a32",
      "epk": "MCowBQYDK2VuAyEAV9tLNZ8jrl4Ubk4lEgVnBHIlBjSMFQwUdT0Mkz0E1CE=",
      "nonce": "AQEBAQEBAQEBAQEB",
      "ciphertext": "/lj4dxDLQk8BdnnEmtblAVMXqB43ogyuF1TB96WUESoVRtQ2QadoIR9oQvzAvSDyOyitTWhvuNc8FZJDG3gE7AqH6rhXo4F2ZqEe4RbGlLqaYNaFhO+sbHvqH8+Vstiie8ANmC/i0uVABI8LcfJovlfYnHIV5fIRho8aRfYq62SsG4/is3+S302QQIZXfQKtpQHvTHIRg1/FYOfF/6eIegmnZzN1wwt3AcwA3p+1nLAD8xshCKanr5Qy5mIJZNHRzgDUseppQeAcCsxEBkAvZjq9bDjbojazi91n5AVCg8uF4a0jz3bzgKeIpkeq84C7z2wz4diTkLFHhYUI0LT+yN5mk0MGbL+GqoNLO9SvdZITKoc9pY8+O094TOdY+UFtHXJKb3vuGRwMzB3+OR4fjNzGT5oywxfIGa7j/0WZG4U1B5w0cYQTd74wGgIcgNLSu1YW7GDWUYTP2KADqYEuIqXt7Qxt11LwYMvxkShE1GdkF4Cv5haH+sm08tJb0oQfmOxyDPunnLg9schiiRypeMFyIh4Fiu8gAriB8Nsp29+i4nMWROufQqaid+t/x7o="
    },
    "offline_config_signature": "hUGmYpfA3FkZ1A8vrCXI6vieuT9+RdxPWTPromuEmha7OSeu9gZo5ishycznzlc+M8STjvdctZ7klMi97vPACw=="
  },
  "revogado": {
    "offline_config": {
      "type": "cmsaas.offline_config",
      "schema_version": 1,
      "installation_id": "inst_fixture",
      "kid": "kid-fixture",
      "version": 4,
      "status": "revoked",
      "issued_at": "2026-12-05T12:00:00.000Z",
      "expires_at": "2026-12-08T12:00:00.000Z",
      "recipient_fpr": "a68cc9b0d0a30cd363f4189bb01e09375b182d8180c43b673fad018d69a42a32",
      "epk": "MCowBQYDK2VuAyEA93/0sQeIv9ymLKC7Fg1CfPV2LYXytcrWgH7Jw/673gk=",
      "nonce": "AQEBAQEBAQEBAQEB",
      "ciphertext": "DjXUTBzIf2SEkq1hvys/v1p0"
    },
    "offline_config_signature": "aOzf9wDN/6HOwIlIK6fzEtsPXO9d314QBQcKY3PjK9xRkd3icZ0EG1sTq4j/1X2dGgfHvwpbDXaiEaOvqSYkBw=="
  },
  "antigo": {
    "offline_config": {
      "type": "cmsaas.offline_config",
      "schema_version": 1,
      "installation_id": "inst_fixture",
      "kid": "kid-fixture",
      "version": 2,
      "status": "active",
      "issued_at": "2026-12-05T12:00:00.000Z",
      "expires_at": "2026-12-08T12:00:00.000Z",
      "recipient_fpr": "a68cc9b0d0a30cd363f4189bb01e09375b182d8180c43b673fad018d69a42a32",
      "epk": "MCowBQYDK2VuAyEA93/0sQeIv9ymLKC7Fg1CfPV2LYXytcrWgH7Jw/673gk=",
      "nonce": "AQEBAQEBAQEBAQEB",
      "ciphertext": "p+0XoEHx6lFDyaXq3alrmJWtjrbyCIUC0xeFfytKNo/PD0BvbUPjsvNU1FwzOqzvfZSIHLqycsVCj4Xk9IHySAhi/aYb1r3Bwtl8tfF01XR4eyAqbRNtqJcPtXUqtL1pUm4hEX1aDuMIt/8czCvtoZrVeLQC6e0qzaYM893oI5t7/oPvGqV5fJIiC4w9cP0zdLocTrSPUzpHJ5TsyR2MWyvomC62x2SCqh2XRFoB09U6dBE8Td7MOuRTPv+Z5VShQbVSgxlEwf8zuttoJVGAE4DQKwLhXlDTpCxudYCBnK1azpZaSNRx1Co9G/kOORTzyjwK5+RlDzllJmNogUpXUftFeIRrXWL1HsuAO3mGnIk3+L6AbxR+loLQqkKyu3Qx4uovpWdiXPi+HqkxzTvF4gXKqRMXXHsojJg1HwCWix7B3Nx6o4P/TSSQdTPcLkOmwPdjFT1VsAEwpAcayUZ5hg9yqMyxKyk7jh6LNuuZL1xz/RiK3WnHBclVdkc8t4Qv22hWtVw3Vp/7UzECrgdab3ncQDoh9eocKJ5JmwYHV86od9IeUnW+S4uIyGpADzM="
    },
    "offline_config_signature": "AV2FR7XnfVccjhAwAgXfr123mGLKymD4+YBLLIrT6wJ9k0bs0q8oT3jJEEeE1T79VfA8bzgu73dNh7AI0C1IAA=="
  },
  "usage": {
    "api_key": "cmsaas-FIXTURE-api-key",
    "raw_body": "{\"type\":\"cmsaas.usage_batch\",\"schema_version\":1,\"installation_id\":\"inst_fixture\",\"batch_id\":\"11111111-1111-4111-8111-111111111111\",\"sequence\":1,\"sent_at\":\"2026-12-06T10:05:00.000Z\",\"items\":[{\"item_id\":\"off:00000000-0000-4000-8000-000000000001\",\"occurred_at\":\"2026-12-06T10:00:00.000Z\",\"offline_config_version\":3,\"task_type\":\"generate-json\",\"provider\":\"openai\",\"model\":\"gpt-fixture\",\"input_tokens\":1000,\"output_tokens\":200,\"cache_read_tokens\":0,\"cache_write_tokens\":0,\"duration_ms\":800,\"status\":\"ok\",\"actor_ref\":\"u1\",\"agent_key\":null,\"trigger_type\":\"manual\",\"estimated_billed_usd\":0.01},{\"item_id\":\"off:00000000-0000-4000-8000-000000000002\",\"occurred_at\":\"2026-12-06T10:00:00.000Z\",\"offline_config_version\":3,\"task_type\":\"generate-json\",\"provider\":\"openai\",\"model\":\"gpt-fixture\",\"input_tokens\":2000,\"output_tokens\":400,\"cache_read_tokens\":0,\"cache_write_tokens\":0,\"duration_ms\":800,\"status\":\"ok\",\"actor_ref\":\"u1\",\"agent_key\":null,\"trigger_type\":\"manual\",\"estimated_billed_usd\":0.01}]}",
    "x_usage_signature": "b9d0b90689465cd29afaf68cde09f92198ad19f6c56fbb7251a05513c926118e",
    "items_sha256": "fd0dba9cd7c56e5707276938eb75eac83a927e78750d3c72ccf6c98abae0fffb"
  }
} as const;

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}
const canonicalJson = (v: unknown) => JSON.stringify(canonical(v));
const RAW = (spki: Buffer) => spki.subarray(spki.length - 32);

type Env = { installation_id: string; kid: string; version: number; status: string; expires_at: string; recipient_fpr: string; epk: string; nonce: string; ciphertext: string };

// Verificador de referencia, independente do modulo do CMSaaS: assinatura ANTES de decifrar.
function abrir(env: Env, sig: string, now: Date, lastVersion = 0) {
  const daily = crypto.createPublicKey({ key: Buffer.from(FIXTURE.daily_public_spki_b64, "base64"), format: "der", type: "spki" });
  if (!crypto.verify(null, Buffer.from(canonicalJson(env)), daily, Buffer.from(sig, "base64"))) throw new Error("assinatura");
  if (env.version <= lastVersion) throw new Error("versao");
  if (now.getTime() > Date.parse(env.expires_at)) throw new Error("vencido");
  const instPriv = crypto.createPrivateKey({ key: Buffer.from(FIXTURE.inst_private_pkcs8_b64, "base64"), format: "der", type: "pkcs8" });
  const instSpki = Buffer.from(FIXTURE.inst_public_spki_b64, "base64");
  if (crypto.createHash("sha256").update(instSpki).digest("hex") !== env.recipient_fpr) throw new Error("destinatario");
  const epkDer = Buffer.from(env.epk, "base64");
  const shared = crypto.diffieHellman({ privateKey: instPriv, publicKey: crypto.createPublicKey({ key: epkDer, format: "der", type: "spki" }) });
  const key = Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([RAW(epkDer), RAW(instSpki)]), Buffer.from(`cmsaas/offline-config/v1|${env.installation_id}|${env.version}`), 32));
  const raw = Buffer.from(env.ciphertext, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(env.nonce, "base64"));
  d.setAAD(Buffer.from(`${env.installation_id}|${env.kid}|${env.version}`));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString("utf8"));
}

describe("fixtures IAcache (formato offline_config e usage-batch)", () => {
  const agora = new Date("2026-12-05T13:00:00.000Z");

  it("envelope valido: assina, decifra e bate com o texto claro", () => {
    expect(abrir(FIXTURE.valido.offline_config, FIXTURE.valido.offline_config_signature, agora, 2)).toEqual(FIXTURE.plain);
    expect(FIXTURE.valido.offline_config.recipient_fpr).toMatch(/^[0-9a-f]{64}$/);
  });

  it("envelope revogado: versao maior, decifra para {} e status revoked", () => {
    expect(FIXTURE.revogado.offline_config.status).toBe("revoked");
    expect(abrir(FIXTURE.revogado.offline_config, FIXTURE.revogado.offline_config_signature, agora, 3)).toEqual({});
  });

  it("versao antiga: assinatura valida, mas o produto recusa por versao <= guardada", () => {
    expect(() => abrir(FIXTURE.antigo.offline_config, FIXTURE.antigo.offline_config_signature, agora, 3)).toThrow("versao");
  });

  it("vencido (apos expires_at) e adulterado sao recusados", () => {
    expect(() => abrir(FIXTURE.valido.offline_config, FIXTURE.valido.offline_config_signature, new Date("2026-12-09T00:00:00.000Z"), 2)).toThrow("vencido");
    expect(() => abrir({ ...FIXTURE.valido.offline_config, kid: "outro" }, FIXTURE.valido.offline_config_signature, agora, 2)).toThrow("assinatura");
  });

  it("lote: X-Usage-Signature e hash dos itens", () => {
    const kUso = Buffer.from(crypto.hkdfSync("sha256", Buffer.from(FIXTURE.usage.api_key), Buffer.from("inst_fixture"), Buffer.from("cmsaas/usage-batch/v1"), 32));
    expect(crypto.createHmac("sha256", kUso).update(FIXTURE.usage.raw_body).digest("hex")).toBe(FIXTURE.usage.x_usage_signature);
    const itens = (JSON.parse(FIXTURE.usage.raw_body).items as Array<{ item_id: string }>).slice().sort((a, b) => (a.item_id < b.item_id ? -1 : 1));
    expect(crypto.createHash("sha256").update(canonicalJson(itens)).digest("hex")).toBe(FIXTURE.usage.items_sha256);
  });
});
