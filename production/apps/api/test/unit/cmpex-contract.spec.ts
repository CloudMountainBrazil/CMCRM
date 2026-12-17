import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validarEventoDeAditivo } from "../../src/modules/cmpex/cmpex-addendum-contract.js";
import { lerConfig, urlDeEventos, validarEventsUrl } from "../../src/modules/cmpex/cmpex-config.js";
import { LimiteDeFalhas } from "../../src/modules/cmpex/cmpex-inbound.controller.js";
import { cmpexBackoffMs } from "../../src/modules/cmpex/cmpex-outbox-drainer.service.js";
import { validar } from "../helpers/mini-json-schema.js";

const aqui = path.dirname(fileURLToPath(import.meta.url));
// apps/api/test/unit -> docs/tecnico/cmpex (raiz do repositório)
const docs = path.resolve(aqui, "../../../../../docs/tecnico/cmpex");
const schema = JSON.parse(readFileSync(path.join(docs, "CMCRM.v2.schema.json"), "utf8")) as Record<
  string,
  unknown
>;
const exemplo = JSON.parse(
  readFileSync(path.join(docs, "CMCRM.v2.exemplo.json"), "utf8"),
) as Record<string, unknown>;

describe("CMCRM.v2 — o exemplo e o schema entregues ao CMPEX", () => {
  it("o exemplo valida contra o schema", () => {
    expect(validar(schema, exemplo)).toEqual([]);
  });

  it("o schema recusa o que o v1 aceitava sem dono/etapa: stage_changed sem etapa, owner_changed sem dono", () => {
    const base = structuredClone(exemplo) as { tipo: string; dados: Record<string, unknown> };
    base.tipo = "opportunity.stage_changed";
    base.dados.situacao = "alterada";
    delete base.dados.etapa;
    expect(validar(schema, base).join("|")).toContain("etapa: obrigatório");
    base.tipo = "opportunity.owner_changed";
    expect(validar(schema, base).join("|")).toContain("dono: obrigatório");
    base.dados.dono = "3c1d2a40-5e7f-4a31-8b0c-1f2e3d4c5b6a";
    expect(validar(schema, base)).toEqual([]);
  });

  it("versao_esquema é 2.0, o tipo e a situação precisam combinar e propriedade desconhecida é recusada", () => {
    const e = structuredClone(exemplo) as {
      versao_esquema: string;
      dados: Record<string, unknown>;
    };
    e.versao_esquema = "1.0";
    expect(validar(schema, e).length).toBeGreaterThan(0);
    const f = structuredClone(exemplo) as { dados: Record<string, unknown> };
    f.dados.situacao = "perdida";
    expect(validar(schema, f).join("|")).toContain("situacao");
    const g = structuredClone(exemplo) as { dados: Record<string, unknown> };
    g.dados.margem = "10";
    expect(validar(schema, g).join("|")).toContain("propriedade não permitida");
  });
});

const evento = {
  contract_version: "cmpex-commercial-change.v1",
  event_id: "3e424bd4-9057-4e13-a840-aa09ac1bd3b9",
  event_type: "addendum.client_accepted",
  occurred_at: "2026-12-12T14:00:00Z",
  tenant_ref: "tenant_demo",
  addendum_ref: "adt-contrato-017-revisao-02",
  origin_crm_opportunity_ref: "66a78f04-fbe2-4113-a7bd-92abf4172550",
  contract_ref: "cmpex-contract-demo-01",
  revision: 2,
  currency: "BRL",
  signed_amount_delta: "25000.00",
  customer_acceptance_evidence_sha256: "a".repeat(64),
};

describe("receptor de aditivo — validação do contrato cmpex-commercial-change.v1", () => {
  it("aceita o exemplo do R5 §6.1 (com 64 hex no lugar do ffff…) e normaliza o delta a 2 casas", () => {
    const r = validarEventoDeAditivo({ ...evento, signed_amount_delta: "25000.000000" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.evento.signedAmountDelta).toBe("25000.00");
  });

  it.each([
    ["contract_version", { contract_version: "x" }],
    ["event_id", { event_id: "nao-uuid" }],
    ["event_type", { event_type: "addendum.cancelled" }],
    ["occurred_at", { occurred_at: "ontem" }],
    ["revision", { revision: 0 }],
    ["currency", { currency: "brl" }],
    ["signed_amount_delta", { signed_amount_delta: "25000" }],
    ["precisão", { signed_amount_delta: "25000.123" }],
    ["evidência", { customer_acceptance_evidence_sha256: "ffff" }],
    ["origem", { origin_crm_opportunity_ref: "crm-opp-original-demo" }],
  ])("recusa %s inválido", (_nome, mudanca) => {
    expect(validarEventoDeAditivo({ ...evento, ...mudanca }).ok).toBe(false);
  });

  it("aceita delta negativo (aditivo de supressão); addendum.adjusted não existe; evidência é obrigatória", () => {
    expect(validarEventoDeAditivo({ ...evento, signed_amount_delta: "-20000.00" }).ok).toBe(true);
    expect(validarEventoDeAditivo({ ...evento, event_type: "addendum.adjusted" }).ok).toBe(false);
    const semEvidencia: Record<string, unknown> = { ...evento };
    delete semEvidencia.customer_acceptance_evidence_sha256;
    expect(validarEventoDeAditivo(semEvidencia).ok).toBe(false);
  });
});

describe("configuração do par e entrega", () => {
  it("o endereço do CMPEX: https, FQDN, sem IP nem credencial; sem valor de fábrica", () => {
    expect(validarEventsUrl("https://cmpex-dev.tail1234.ts.net")).toBeNull();
    expect(validarEventsUrl("https://cmpex-dev.tail1234.ts.net/")).toBeNull();
    // A3: o endereço do par não leva caminho (o caminho do receptor é fixo)
    expect(validarEventsUrl("https://cmpex-dev.tail1234.ts.net/api/events")).toMatch(/sem caminho/);
    expect(urlDeEventos("https://cmpex-dev.tail1234.ts.net/")).toBe(
      "https://cmpex-dev.tail1234.ts.net/api/external/cmcrm/v1/eventos",
    );
    expect(validarEventsUrl(`${"http"}://cmpex.exemplo.ts.net`)).toMatch(/https/);
    expect(validarEventsUrl("https://192.168.3.50")).toMatch(/FQDN/);
    expect(validarEventsUrl("https://cmpex")).toMatch(/FQDN/);
    expect(validarEventsUrl("https://u:p@cmpex.exemplo.ts.net")).toMatch(/credencial/);
    expect(lerConfig({})).toEqual({
      pairId: null,
      eventsUrl: null,
      wonRequiresAcceptedProposal: false,
    });
    expect(lerConfig({ wonRequiresAcceptedProposal: "true" }).wonRequiresAcceptedProposal).toBe(
      true,
    );
  });

  it("backoff exponencial com teto de 1 h", () => {
    expect(cmpexBackoffMs(1)).toBe(30_000);
    expect(cmpexBackoffMs(3)).toBe(120_000);
    expect(cmpexBackoffMs(50)).toBe(3_600_000);
  });

  it("limite de falhas de autenticação: bloqueia na 20ª, libera depois da janela e ao autenticar", () => {
    const l = new LimiteDeFalhas();
    const t0 = 1_000_000;
    for (let i = 0; i < 19; i++) l.registrar("ip", t0);
    expect(l.bloqueado("ip", t0)).toBe(false);
    l.registrar("ip", t0);
    expect(l.bloqueado("ip", t0)).toBe(true);
    expect(l.bloqueado("outro", t0)).toBe(false);
    expect(l.bloqueado("ip", t0 + 5 * 60_000 + 1)).toBe(false);
    l.registrar("ip", t0 + 10);
    l.limpar("ip");
    expect(l.bloqueado("ip", t0 + 10)).toBe(false);
  });
});
