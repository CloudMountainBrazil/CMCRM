import { describe, expect, it } from "vitest";
import { montarLicencaAplicada } from "../src/platform/heartbeat-payload.js";

/**
 * U-INT-03-cmcrm (QA E2E 08/11/2026, INT-025) — `montarLicencaAplicada` é a peça que o
 * contrato aditivo do heartbeat pediu: o que esta instalação tem APLICADO agora (não o que
 * está prestes a receber nesta rodada). Arquivo próprio, e não um caso a mais em
 * `heartbeat-payload.spec.ts`, porque esta derivação não depende de nenhuma das quatro
 * coletas que aquele arquivo testa (Loki/scan/config_snapshot/services) — um teste que
 * precisasse montá-las não estaria testando esta unidade.
 */
describe("montarLicencaAplicada: o que a instalação tem APLICADO, para o CMSaaS confrontar com o que ordenou (U-INT-03-cmcrm/INT-025)", () => {
  it("sem linha nenhuma (primeira execução desta instalação): nunca verificou", () => {
    expect(montarLicencaAplicada(undefined)).toEqual({
      verified: false,
      status: "unverified",
      block_mode: null,
      modules: [],
      valid_until: null,
      verified_at: null,
    });
  });

  it("license_verified = false (assinatura falhou no último heartbeat que chegou): verified=false, nada em vigor", () => {
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: "read_only",
      modules: ["crm", "ia"],
      license_status: "active",
      license_verified: false,
      license_valid_until: new Date(Date.now() + 86_400_000),
    });

    // block_mode/modules continuam presentes na coluna (do último heartbeat que um dia
    // verificou) mas não são reportados como EM VIGOR — não verificada é stale demais para
    // confiar, mesmo critério de `LicenseEnforcementGuard`/`deriveLicenseStatus`.
    expect(aplicada).toEqual({
      verified: false,
      status: "unverified",
      block_mode: null,
      modules: [],
      valid_until: null,
      verified_at: null,
    });
  });

  it("verificada e dentro da validade: block_mode/modules/valid_until em vigor, status 'active'", () => {
    const validUntil = new Date(Date.now() + 86_400_000);
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: "read_only",
      modules: ["crm", "ia"],
      license_status: "active",
      license_verified: true,
      license_valid_until: validUntil,
    });

    expect(aplicada).toEqual({
      verified: true,
      status: "active",
      block_mode: "read_only",
      modules: ["crm", "ia"],
      valid_until: validUntil.toISOString(),
      verified_at: null,
    });
  });

  it("verificada mas vencida: status 'expired', mesmo com block_mode/modules em vigor", () => {
    const validUntil = new Date("2020-01-01T00:00:00Z");
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: null,
      modules: ["crm"],
      license_status: "active",
      license_verified: true,
      license_valid_until: validUntil,
    });

    expect(aplicada.status).toBe("expired");
    expect(aplicada.verified).toBe(true);
    expect(aplicada.modules).toEqual(["crm"]);
  });

  it("verificada e suspensa pelo CMSaaS: status 'suspended'", () => {
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: "full_lockout",
      modules: [],
      license_status: "suspended",
      license_verified: true,
      license_valid_until: new Date(Date.now() + 86_400_000),
    });

    expect(aplicada.status).toBe("suspended");
    expect(aplicada.block_mode).toBe("full_lockout");
  });

  it("migration 0095: verified_at reflete license_verified_at (ISO), nunca last_heartbeat_at", () => {
    const validUntil = new Date(Date.now() + 86_400_000);
    const verifiedAt = new Date("2026-11-08T12:00:00Z");
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: "read_only",
      modules: ["crm"],
      license_status: "active",
      license_verified: true,
      license_valid_until: validUntil,
      license_verified_at: verifiedAt,
    });

    expect(aplicada.verified_at).toBe(verifiedAt.toISOString());
  });

  it("migration 0095: license_verified=false (heartbeat atual não verificou) mantém verified_at null mesmo com license_verified_at preenchida de uma verificação anterior", () => {
    const aplicada = montarLicencaAplicada({
      last_log_sync_at: null,
      vuln_scan_json: null,
      vuln_scan_at: null,
      block_mode: "read_only",
      modules: ["crm"],
      license_status: "active",
      license_verified: false,
      license_valid_until: new Date(Date.now() + 86_400_000),
      license_verified_at: new Date("2026-11-01T00:00:00Z"),
    });

    // Mesmo critério de "license_verified=false -> nada em vigor": verified_at de uma rodada
    // anterior não é "em vigor" se ESTA linha diz que a verificação mais recente falhou —
    // reportar o instante antigo sugeriria uma licença que o estado atual já nega.
    expect(aplicada.verified_at).toBeNull();
  });
});
