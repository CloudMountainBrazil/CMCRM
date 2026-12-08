import { describe, expect, it } from "vitest";
import {
  AVISO_DO_EVENTO,
  avaliarOrdem,
  catalogoDeEventos,
  DETAILS_MAX_BYTES,
  DETALHES_DO_EVENTO,
  deveAvisarNoSino,
  EVENTOS,
  MARCO_POR_PADRAO,
  MARCOS_FORTES,
  TRANSICAO,
  tituloDoMarco,
  validarEvento,
  type NomeDeEvento,
} from "../../src/modules/presales-inbound/inbound-contract.js";
import { PresalesInboundController } from "../../src/modules/presales-inbound/presales-inbound.controller.js";
import { detailsMinimo } from "../helpers/presales-catalogo.js";

/**
 * Obra 2 / 1A + I2C — o catálogo de 30 eventos de `cmcrm-inbound.v1` (fonte:
 * `CATALOGO-EVENTOS.md`, ajustes A1-A5 do master). O que só a unidade prova: as tabelas
 * exaustivas, a validação de `details` e o corpo do `event-catalog`. O caminho com banco
 * (202, idempotência, sino) está em `test/integration/presales-inbound-catalogo-eventos.spec.ts`.
 */

const ANTIGOS: readonly NomeDeEvento[] = [
  "assigned",
  "reassigned",
  "returned",
  "cancellation_ack",
  "in_analysis",
  "poc_started",
  "poc_accepted",
  "pricing_ready",
  "proposal_ready",
  "proposal_sent",
  "proposal_accepted",
  "proposal_rejected",
  "proposal_declined",
  "completed",
  "sla_breached",
];

const NOVOS: readonly NomeDeEvento[] = [
  "analysis_completed",
  "analysis_failed",
  "section_reanalyzed",
  "conformity_updated",
  "documents_added",
  "proposal_generated",
  "proposal_submitted",
  "proposal_step_approved",
  "poc_created",
  "poc_pending_approval",
  "poc_lost",
  "requirements_reviewed",
  "project_canceled",
  "requirements_review_reopened",
  "proposal_discarded",
];

const agora = new Date().toISOString();
const corpoDe = (evento: NomeDeEvento, extra: Record<string, unknown> = {}) => ({
  event: evento,
  occurred_at: agora,
  ...(evento === "returned" ? { reason: "faltou o quantitativo" } : {}),
  ...extra,
});

describe("obra 2 — o catálogo tem 30 nomes e todas as tabelas são exaustivas", () => {
  it("EVENTOS = 15 antigos + 15 novos, sem repetição", () => {
    expect(EVENTOS).toHaveLength(30);
    expect(new Set(EVENTOS).size).toBe(30);
    expect([...EVENTOS].sort()).toEqual([...ANTIGOS, ...NOVOS].sort());
  });

  it.each([...EVENTOS])(
    "%s está em MARCO_POR_PADRAO, TRANSICAO, AVISO_DO_EVENTO e DETALHES_DO_EVENTO",
    (e) => {
      expect(typeof MARCO_POR_PADRAO[e]).toBe("boolean");
      expect(TRANSICAO).toHaveProperty(e);
      expect(["sempre", "se_marco", "nunca"]).toContain(AVISO_DO_EVENTO[e]);
      expect(DETALHES_DO_EVENTO).toHaveProperty(e);
      expect(tituloDoMarco(e, "Oportunidade X")).toContain("Oportunidade X");
    },
  );

  it("os Records não têm chave a mais que EVENTOS", () => {
    for (const tabela of [MARCO_POR_PADRAO, TRANSICAO, AVISO_DO_EVENTO, DETALHES_DO_EVENTO]) {
      expect(Object.keys(tabela).sort()).toEqual([...EVENTOS].sort());
    }
  });

  it("todo evento novo é atividade (TRANSICAO null) e não é marco por padrão", () => {
    for (const e of NOVOS) {
      expect(TRANSICAO[e]).toBeNull();
      expect(MARCO_POR_PADRAO[e]).toBe(false);
    }
  });

  it("MARCO_POR_PADRAO e TRANSICAO dos 15 antigos não mudaram", () => {
    const marcos: Record<string, boolean> = {
      assigned: true,
      reassigned: true,
      returned: true,
      cancellation_ack: true,
      in_analysis: true,
      poc_started: false,
      poc_accepted: false,
      pricing_ready: false,
      proposal_ready: true,
      proposal_sent: false,
      proposal_accepted: false,
      proposal_rejected: false,
      proposal_declined: false,
      completed: true,
      sla_breached: true,
    };
    for (const e of ANTIGOS) expect(MARCO_POR_PADRAO[e]).toBe(marcos[e]);
    expect(TRANSICAO.assigned).toBe("assigned");
    expect(TRANSICAO.reassigned).toBe("assigned");
    expect(TRANSICAO.returned).toBe("returned");
    expect(TRANSICAO.cancellation_ack).toBe("cancelled");
    expect(TRANSICAO.in_analysis).toBe("in_analysis");
    expect(TRANSICAO.completed).toBe("completed");
    for (const e of ANTIGOS.filter(
      (x) =>
        ![
          "assigned",
          "reassigned",
          "returned",
          "cancellation_ack",
          "in_analysis",
          "completed",
        ].includes(x),
    )) {
      expect(TRANSICAO[e]).toBeNull();
    }
  });

  it("MARCOS_FORTES (e-mail) continua sendo os mesmos três", () => {
    expect([...MARCOS_FORTES].sort()).toEqual(["cancellation_ack", "proposal_ready", "returned"]);
  });

  it("tituloDoMarco tem texto fixo próprio nos cinco do catálogo, sem número de details", () => {
    for (const e of [
      "analysis_completed",
      "poc_accepted",
      "poc_lost",
      "proposal_accepted",
      "proposal_declined",
    ] as const) {
      const t = tituloDoMarco(e, "Acme");
      expect(t).toContain("Acme");
      expect(t).not.toBe(tituloDoMarco("project_canceled", "Acme")); // não é o texto genérico
      expect(t).not.toMatch(/\d/);
    }
    expect(tituloDoMarco("poc_accepted", "Acme")).not.toBe(tituloDoMarco("poc_lost", "Acme"));
    expect(tituloDoMarco("proposal_accepted", "Acme")).not.toBe(
      tituloDoMarco("proposal_declined", "Acme"),
    );
  });
});

describe("obra 2 — o sino: avisa = sempre || (se_marco && is_milestone)", () => {
  it("os oito do A1 continuam se_marco; proposal_sent/proposal_rejected são sempre (S-INT-05); o resto segue a coluna Sino", () => {
    const seMarco = [
      "assigned",
      "reassigned",
      "in_analysis",
      "returned",
      "cancellation_ack",
      "completed",
      "proposal_ready",
      "sla_breached",
    ];
    const sempre = [
      "proposal_sent",
      "proposal_rejected",
      "proposal_accepted",
      "proposal_declined",
      "poc_accepted",
      "poc_lost",
    ];
    for (const e of EVENTOS) {
      const esperado =
        seMarco.includes(e) || e === "analysis_completed"
          ? "se_marco"
          : sempre.includes(e)
            ? "sempre"
            : "nunca";
      expect(AVISO_DO_EVENTO[e]).toBe(esperado);
    }
  });

  it("avisa nos oito do A1 quando é marco, e não avisa quando não é", () => {
    for (const e of ["assigned", "completed", "proposal_ready", "sla_breached"] as const) {
      expect(deveAvisarNoSino(e, true)).toBe(true);
      expect(deveAvisarNoSino(e, false)).toBe(false);
    }
  });

  it("S-INT-05: proposal_sent e proposal_rejected avisam mesmo sem is_milestone (o CMPCP não o envia)", () => {
    for (const e of ["proposal_sent", "proposal_rejected"] as const) {
      expect(deveAvisarNoSino(e, false)).toBe(true);
      expect(deveAvisarNoSino(e, true)).toBe(true);
    }
  });

  it("sempre avisa, mesmo sem is_milestone; nunca não avisa, nem com is_milestone", () => {
    for (const e of EVENTOS) {
      if (AVISO_DO_EVENTO[e] === "sempre") {
        expect(deveAvisarNoSino(e, false)).toBe(true);
        expect(deveAvisarNoSino(e, true)).toBe(true);
      }
      if (AVISO_DO_EVENTO[e] === "nunca") {
        expect(deveAvisarNoSino(e, false)).toBe(false);
        expect(deveAvisarNoSino(e, true)).toBe(false);
      }
    }
  });

  it("analysis_completed: a 1ª (is_milestone true explícito) avisa; a 2ª (padrão false) não", () => {
    const primeira = validarEvento(
      corpoDe("analysis_completed", {
        is_milestone: true,
        details: detailsMinimo("analysis_completed"),
      }),
    );
    const segunda = validarEvento(
      corpoDe("analysis_completed", {
        details: { ...detailsMinimo("analysis_completed"), first: false },
      }),
    );
    expect(primeira.ok && deveAvisarNoSino("analysis_completed", primeira.valor.is_milestone)).toBe(
      true,
    );
    expect(segunda.ok && deveAvisarNoSino("analysis_completed", segunda.valor.is_milestone)).toBe(
      false,
    );
  });
});

describe("obra 2 — atividade depois de demanda encerrada nunca é 409", () => {
  it("avaliarOrdem devolve `aplicar` para todo evento de TRANSICAO null, em todo estado", () => {
    const estados = [
      null,
      "queued",
      "assigned",
      "in_analysis",
      "returned",
      "cancelled",
      "completed",
    ] as const;
    const atividades = EVENTOS.filter((e) => TRANSICAO[e] === null);
    expect(atividades).toHaveLength(24); // 9 antigos + 15 novos
    for (const estado of estados) {
      for (const e of atividades) expect(avaliarOrdem(estado, e)).toBe("aplicar");
    }
  });
});

describe("obra 2 — validação de details (A4/A5)", () => {
  it.each([...EVENTOS])(
    "%s: sem details só passa se nenhuma chave for obrigatória (os 15 antigos sempre passam)",
    (e) => {
      const r = validarEvento(corpoDe(e));
      const temObrigatoria = Object.values(DETALHES_DO_EVENTO[e]).some((x) => x.obrigatoria);
      if (ANTIGOS.includes(e)) expect(r.ok).toBe(true);
      else expect(r.ok).toBe(!temObrigatoria);
      if (!r.ok) {
        expect(r.erro.error).toBe("invalid_payload");
        expect(r.erro.reason).toBe("required");
        expect(r.erro.field).toMatch(/^details\./);
      }
    },
  );

  it.each([...EVENTOS])("%s: aceita details com as chaves obrigatórias e o devolve", (e) => {
    const details = detailsMinimo(e);
    const r = validarEvento(corpoDe(e, { details }));
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.valor.details).toEqual(Object.keys(details).length > 0 ? details : undefined);
  });

  it("nenhuma chave dos 15 antigos é obrigatória", () => {
    for (const e of ANTIGOS) {
      expect(Object.values(DETALHES_DO_EVENTO[e]).some((x) => x.obrigatoria)).toBe(false);
    }
  });

  it("CRM-FINAL1 D3: proposal_step_approved aceita approver_name OPCIONAL (texto até 120)", () => {
    const base = { proposal_version: 1, step: 1, steps_total: 2 };
    const sem = validarEvento(corpoDe("proposal_step_approved", { details: base }));
    expect(sem.ok).toBe(true);
    const com = validarEvento(
      corpoDe("proposal_step_approved", { details: { ...base, approver_name: "Mariana Costa" } }),
    );
    expect(com.ok).toBe(true);
    if (com.ok) expect(com.valor.details).toEqual({ ...base, approver_name: "Mariana Costa" });
    expect(catalogoDeEventos().details_keys.proposal_step_approved).toContain("approver_name");
    for (const ruim of ["", "   ", "x".repeat(121), "a\nb", 7]) {
      const r = validarEvento(
        corpoDe("proposal_step_approved", { details: { ...base, approver_name: ruim } }),
      );
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro.field).toBe("details.approver_name");
    }
  });

  it("CRM-FINAL2 D3: proposal_step_approved aceita approver_role OPCIONAL (1 a 120, sem controle)", () => {
    const base = { proposal_version: 1, step: 2, steps_total: 2, approver_name: "Mariana Costa" };
    const com = validarEvento(
      corpoDe("proposal_step_approved", {
        details: { ...base, approver_role: "Diretora Comercial" },
      }),
    );
    expect(com.ok).toBe(true);
    if (com.ok) expect(com.valor.details).toEqual({ ...base, approver_role: "Diretora Comercial" });
    expect(validarEvento(corpoDe("proposal_step_approved", { details: base })).ok).toBe(true);
    expect(catalogoDeEventos().details_keys.proposal_step_approved).toContain("approver_role");
    for (const ruim of ["", "   ", "x".repeat(121), "a\nb", 7]) {
      const r = validarEvento(
        corpoDe("proposal_step_approved", { details: { ...base, approver_role: ruim } }),
      );
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro.field).toBe("details.approver_role");
    }
  });

  it("chave desconhecida → 422 com field e reason unknown_key", () => {
    const r = validarEvento(corpoDe("assigned", { details: { documents_count: 3, banana: 1 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro).toMatchObject({
        error: "invalid_payload",
        field: "details.banana",
        reason: "unknown_key",
      });
      expect(r.erro.message).toBeTruthy();
    }
  });

  it("chave de OUTRO evento também é desconhecida (a tabela é por evento)", () => {
    const r = validarEvento(corpoDe("assigned", { details: { proposal_version: 1 } }));
    expect(!r.ok && r.erro.reason).toBe("unknown_key");
  });

  it("__proto__ e constructor não passam pela tabela", () => {
    const r = validarEvento(corpoDe("assigned", { details: JSON.parse('{"__proto__": 1}') }));
    expect(!r.ok && r.erro.field).toBe("details.__proto__");
    const c = validarEvento(corpoDe("assigned", { details: { constructor: 1 } }));
    expect(!c.ok && c.erro.reason).toBe("unknown_key");
  });

  it("tipo errado → reason type", () => {
    const casos: [NomeDeEvento, Record<string, unknown>, string][] = [
      ["assigned", { documents_count: "3" }, "details.documents_count"],
      ["assigned", { documents_count: 3.5 }, "details.documents_count"],
      ["sla_breached", { sla_stage: "Etapa 1" }, "details.sla_stage"],
      ["poc_created", { poc_id: "tem espaço" }, "details.poc_id"],
      ["poc_created", { poc_id: "ok", planned_start: "16/11/2026" }, "details.planned_start"],
      [
        "analysis_completed",
        { ...detailsMinimo("analysis_completed"), first: "sim" },
        "details.first",
      ],
      ["assigned", { assignment_mode: 7 }, "details.assignment_mode"],
      ["conformity_updated", { conformity_pct: "80" }, "details.conformity_pct"],
    ];
    for (const [e, details, field] of casos) {
      const r = validarEvento(corpoDe(e, { details }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro).toMatchObject({ error: "invalid_payload", field, reason: "type" });
    }
  });

  it("faixa errada → reason range", () => {
    const casos: [NomeDeEvento, Record<string, unknown>, string][] = [
      ["assigned", { documents_count: 501 }, "details.documents_count"],
      ["assigned", { documents_count: -1 }, "details.documents_count"],
      ["assigned", { assignment_mode: "random" }, "details.assignment_mode"],
      ["reassigned", { assignment_mode: "auto" }, "details.assignment_mode"],
      ["proposal_sent", { proposal_version: 0 }, "details.proposal_version"],
      ["conformity_updated", { conformity_pct: 100.5 }, "details.conformity_pct"],
      ["conformity_updated", { conformity_pct: -0.1 }, "details.conformity_pct"],
      ["conformity_updated", { conformity_pct: 12.34 }, "details.conformity_pct"],
      ["poc_created", { poc_id: "ok", planned_start: "2026-02-30" }, "details.planned_start"],
      ["poc_pending_approval", { poc_id: "ok", decision: "maybe" }, "details.decision"],
    ];
    for (const [e, details, field] of casos) {
      const r = validarEvento(corpoDe(e, { details }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro).toMatchObject({ error: "invalid_payload", field, reason: "range" });
    }
  });

  it("limites inclusivos e pct com uma casa passam", () => {
    expect(validarEvento(corpoDe("assigned", { details: { documents_count: 0 } })).ok).toBe(true);
    expect(validarEvento(corpoDe("assigned", { details: { documents_count: 500 } })).ok).toBe(true);
    for (const pct of [0, 100, 87.5, 0.1]) {
      expect(
        validarEvento(corpoDe("conformity_updated", { details: { conformity_pct: pct } })).ok,
      ).toBe(true);
    }
    expect(
      validarEvento(
        corpoDe("poc_created", { details: { poc_id: "a", planned_start: "2028-02-29" } }),
      ).ok,
    ).toBe(true);
  });

  it("chave obrigatória ausente → reason required", () => {
    const r = validarEvento(
      corpoDe("analysis_completed", { details: { first: true, analysis_version: 1 } }),
    );
    expect(!r.ok && r.erro).toMatchObject({ field: "details.review_points", reason: "required" });
    const s = validarEvento(corpoDe("project_canceled"));
    expect(!s.ok && s.erro).toMatchObject({ field: "details.previous_status", reason: "required" });
  });

  it("null como valor não é aceito (a chave deve ficar de fora)", () => {
    const r = validarEvento(corpoDe("assigned", { details: { documents_count: null } }));
    expect(!r.ok && r.erro).toMatchObject({ field: "details.documents_count", reason: "type" });
  });

  it("valor aninhado → reason not_flat; details que não é objeto → not_flat em `details`", () => {
    for (const valor of [{ a: 1 }, [1, 2]]) {
      const r = validarEvento(corpoDe("assigned", { details: { documents_count: valor } }));
      expect(!r.ok && r.erro).toMatchObject({
        field: "details.documents_count",
        reason: "not_flat",
      });
    }
    for (const bruto of [[1], "texto", 7, true]) {
      const r = validarEvento(corpoDe("assigned", { details: bruto }));
      expect(!r.ok && r.erro).toMatchObject({ field: "details", reason: "not_flat" });
    }
  });

  it("details > 2048 bytes serializado → reason too_large; no limite passa", () => {
    const gordo = validarEvento(
      corpoDe("assigned", { details: { assignment_mode: "x".repeat(DETAILS_MAX_BYTES) } }),
    );
    expect(!gordo.ok && gordo.erro).toMatchObject({ field: "details", reason: "too_large" });
    const chaves: Record<string, number> = {};
    for (let i = 0; i < 400; i++) chaves[`k${i}`] = 1;
    const muitas = validarEvento(corpoDe("assigned", { details: chaves }));
    expect(!muitas.ok && muitas.erro.reason).toBe("too_large");
    // `{"assignment_mode":"…"}` com o valor preenchendo exatamente 2048 bytes serializados.
    const prefixo = JSON.stringify({ assignment_mode: "" }).length;
    const limite = validarEvento(
      corpoDe("assigned", {
        details: { assignment_mode: "x".repeat(DETAILS_MAX_BYTES - prefixo) },
      }),
    );
    // dentro do tamanho, mas fora da enum: o erro agora é `range`, não `too_large`.
    expect(!limite.ok && limite.erro.reason).toBe("range");
  });

  it("details null ou ausente é o mesmo que sem details", () => {
    const r = validarEvento(corpoDe("assigned", { details: null }));
    expect(r.ok && r.valor.details).toBeUndefined();
  });

  it("erro de corpo (generic) tem precedência sobre details e mantém o formato antigo", () => {
    const r = validarEvento({ event: "returned", occurred_at: agora, details: { banana: 1 } });
    expect(!r.ok && r.erro.error).toBe("invalid_payload");
    expect(!r.ok && r.erro.details?.join(" ")).toContain("reason é obrigatório em returned");
  });
});

describe("obra 2 — unknown_event (A3)", () => {
  it("nome desconhecido → unknown_event com o nome saneado", () => {
    const r = validarEvento({ event: "assumida", occurred_at: agora });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro.error).toBe("unknown_event");
      expect(r.erro.event).toBe("assumida");
      expect(r.erro.message).toBeTruthy();
    }
  });

  it("o nome é truncado em 64 e reduzido a [A-Za-z0-9_.-]", () => {
    const r = validarEvento({
      event: `<script>alert(1)</script>${"a".repeat(100)}`,
      occurred_at: agora,
    });
    expect(!r.ok && r.erro.event).toMatch(/^[A-Za-z0-9_.-]{0,64}$/);
    // truncado em 64 ANTES de reduzir: os 25 caracteres de `<script>alert(1)</script>` perdem os símbolos
    expect(!r.ok && r.erro.event).toBe("scriptalert1script" + "a".repeat(39));
    expect((!r.ok && r.erro.event)?.length).toBeLessThanOrEqual(64);
  });

  it("evento ausente não é unknown_event: é corpo inválido", () => {
    const r = validarEvento({ occurred_at: agora });
    expect(!r.ok && r.erro.error).toBe("invalid_payload");
  });
});

describe("obra 2 — GET /event-catalog (A2)", () => {
  it("o corpo traz os 30 nomes e details_keys derivado da MESMA tabela da validação", () => {
    const c = catalogoDeEventos();
    expect(c.contract).toBe("cmcrm-inbound.v1");
    expect(c.details).toBe(true);
    expect(c.events).toEqual([...EVENTOS]);
    expect(c.events).toHaveLength(30);
    expect(c.events).toContain("requirements_review_reopened");
    // CRM-DISC (d): o descarte de proposta é anunciado, com as duas chaves do contrato.
    expect(c.events).toContain("proposal_discarded");
    expect(c.details_keys.proposal_discarded).toEqual(["presales_proposal_id", "version"]);
    expect(c.details_keys.requirements_review_reopened).toEqual([
      "origin",
      "conformity_pct",
      "review_points",
    ]);
    expect(Object.keys(c.details_keys).sort()).toEqual([...EVENTOS].sort());
    for (const e of EVENTOS) {
      expect(c.details_keys[e]).toEqual(Object.keys(DETALHES_DO_EVENTO[e]));
      // e toda chave anunciada é aceita pela validação
      for (const [chave, regra] of Object.entries(DETALHES_DO_EVENTO[e])) {
        expect(regra.tipo).toBeTruthy();
        expect(chave).toMatch(/^[a-z_]+$/);
      }
    }
  });

  function reply() {
    const out: { status?: number; type?: string; body?: unknown } = {};
    const r = {
      status(n: number) {
        out.status = n;
        return r;
      },
      type(t: string) {
        out.type = t;
        return r;
      },
      send(b: unknown) {
        out.body = b;
        return r;
      },
    };
    return { r, out };
  }

  it("com X-Pair-Key válido → 200 com o catálogo", async () => {
    const verificador = { verificar: async () => ({ ok: true, pair: {} }) };
    const ctrl = new PresalesInboundController({} as never, verificador as never, {} as never);
    const { r, out } = reply();
    await ctrl.catalogoDeEventos(
      { headers: { "x-pair-key": "chave-valida" } } as never,
      r as never,
    );
    expect(out.status).toBe(200);
    expect(out.body).toEqual(JSON.parse(JSON.stringify(catalogoDeEventos())));
  });

  it("sem X-Pair-Key (ou inválida) → a recusa do verificador, sem catálogo", async () => {
    const chamadas: string[] = [];
    const verificador = {
      verificar: async (k: string) => {
        chamadas.push(k);
        return {
          ok: false,
          status: 401,
          error: "unauthorized",
          message: "Pair key ausente ou inválida.",
        };
      },
    };
    const ctrl = new PresalesInboundController({} as never, verificador as never, {} as never);
    const { r, out } = reply();
    await ctrl.catalogoDeEventos({ headers: {} } as never, r as never);
    expect(chamadas).toEqual([""]);
    expect(out.status).toBe(401);
    expect(out.body).toEqual({ error: "unauthorized", message: "Pair key ausente ou inválida." });
    expect(JSON.stringify(out.body)).not.toContain("assigned");
  });
});
