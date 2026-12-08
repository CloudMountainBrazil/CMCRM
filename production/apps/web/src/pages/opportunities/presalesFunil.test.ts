import { describe, expect, it } from "vitest";
import {
  EVENTOS_DO_CONTRATO,
  ROTULO_DO_EVENTO,
  ROTULO_DO_EVENTO_DESCONHECIDO,
  rotuloDoEvento,
  type DemandaEventoDto,
  type DetalhesDoEvento,
} from "../../api/presales.js";
import { chipsDoEvento, chipsDoPasso, passosDoFunil, type Passo } from "./presalesFunil.js";

let seq = 0;
function ev(
  event: string,
  occurredAt: string,
  extra: Partial<DemandaEventoDto> = {},
  details?: DetalhesDoEvento,
): DemandaEventoDto {
  seq += 1;
  return {
    id: `e${String(seq).padStart(3, "0")}`,
    demandId: "d1",
    event,
    occurredAt,
    receivedAt: occurredAt,
    isMilestone: false,
    actorName: null,
    note: null,
    reason: null,
    elapsedSinceSentSeconds: null,
    elapsedSinceAssignedSeconds: null,
    ...(details ? { details } : {}),
    ...extra,
  };
}

const dia = (n: number) => `2026-11-${String(n).padStart(2, "0")}T12:00:00.000Z`;

function por(passos: Passo[], chave: Passo["chave"]): Passo {
  const p = passos.find((x) => x.chave === chave);
  if (!p) throw new Error(`passo ${chave} ausente: ${passos.map((x) => x.chave).join(",")}`);
  return p;
}
const estados = (passos: Passo[]) => passos.map((p) => `${p.chave}:${p.estado}`);

describe("passosDoFunil", () => {
  it("sem nenhum evento: Enviada acesa, Assumida é a atual, o resto apagado, opcionais ausentes", () => {
    const passos = passosDoFunil([], "queued");
    expect(estados(passos)).toEqual([
      "enviada:aceso",
      "assumida:atual",
      "em_analise:apagado",
      "analise_ia:apagado",
      "proposta_gerada:apagado",
      "aprovada_internamente:apagado",
      "enviada_ao_cliente:apagado",
      "decisao_do_cliente:apagado",
      "concluida:apagado",
    ]);
    expect(passos.filter((p) => p.estado === "atual")).toHaveLength(1);
  });

  it("Enviada leva a data e o ator do envio da demanda", () => {
    const passos = passosDoFunil([], null, { occurred_at: dia(1), actor_name: "Ana" });
    expect(por(passos, "enviada").ultimo).toEqual({
      occurred_at: dia(1),
      actor_name: "Ana",
      details: {},
    });
  });

  it("acende com o evento e mostra data, ator e details da ocorrência mais recente", () => {
    const passos = passosDoFunil(
      [
        ev("assigned", dia(2), { actorName: "Bia" }, { assignment_mode: "auto" }),
        ev("in_analysis", dia(3), { actorName: "Caio" }),
      ],
      "in_analysis",
    );
    expect(por(passos, "assumida")).toMatchObject({
      estado: "aceso",
      vezes: 1,
      ultimo: { occurred_at: dia(2), actor_name: "Bia", details: { assignment_mode: "auto" } },
    });
    expect(por(passos, "em_analise").estado).toBe("aceso");
    expect(por(passos, "analise_ia").estado).toBe("atual");
  });

  it("×N: assigned + reassigned contam juntos e o último é o mais recente, mesmo fora de ordem", () => {
    const passos = passosDoFunil(
      [
        ev("reassigned", dia(5), { actorName: "Duda" }),
        ev("assigned", dia(2), { actorName: "Bia" }),
        ev("reassigned", dia(4), { actorName: "Caio" }),
      ],
      "assigned",
    );
    const p = por(passos, "assumida");
    expect(p.vezes).toBe(3);
    expect(p.ultimo?.actor_name).toBe("Duda");
    expect(p.ocorrencias.map((o) => o.actorName)).toEqual(["Duda", "Caio", "Bia"]); // recente primeiro
  });

  it("empata pelo instante do fato com a ordem de chegada", () => {
    const a = ev("assigned", dia(2), { actorName: "Primeira", receivedAt: dia(2) });
    const b = ev("reassigned", dia(2), {
      actorName: "Segunda",
      receivedAt: "2026-11-02T12:00:05.000Z",
    });
    expect(por(passosDoFunil([b, a], null), "assumida").ultimo?.actor_name).toBe("Segunda");
  });

  it("Análise por IA: ×N e chips da análise MAIS RECENTE", () => {
    const passos = passosDoFunil(
      [
        ev("analysis_completed", dia(3), {}, { conformity_pct: 61.5, review_points: 9 }),
        ev("analysis_completed", dia(6), {}, { conformity_pct: 82, review_points: 3 }),
      ],
      "in_analysis",
    );
    const p = por(passos, "analise_ia");
    expect(p.vezes).toBe(2);
    expect(chipsDoPasso(p)).toEqual(["Conformidade 82%", "3 pontos a confirmar"]);
  });

  it("sem registro: passo obrigatório apagado ANTES de um aceso fica oco; opcional nunca", () => {
    const passos = passosDoFunil([ev("proposal_sent", dia(9))], "assigned");
    expect(por(passos, "assumida").estado).toBe("sem_registro");
    expect(por(passos, "em_analise").estado).toBe("sem_registro");
    expect(por(passos, "proposta_gerada").estado).toBe("sem_registro");
    expect(por(passos, "aprovada_internamente").estado).toBe("sem_registro");
    expect(por(passos, "enviada_ao_cliente").estado).toBe("aceso");
    expect(por(passos, "decisao_do_cliente").estado).toBe("atual");
    expect(passos.some((p) => p.chave === "poc" || p.chave === "precificacao")).toBe(false);
  });

  it("atual é um só: o primeiro obrigatório apagado depois do último aceso", () => {
    const passos = passosDoFunil(
      [ev("assigned", dia(2)), ev("in_analysis", dia(3)), ev("analysis_completed", dia(4))],
      "in_analysis",
    );
    expect(passos.filter((p) => p.estado === "atual").map((p) => p.chave)).toEqual([
      "proposta_gerada",
    ]);
  });

  it("opcional ausente não aparece; com evento de abertura aparece apagado e nunca é o atual", () => {
    const so = passosDoFunil([ev("poc_created", dia(3)), ev("assigned", dia(2))], "assigned");
    expect(por(so, "poc")).toMatchObject({ estado: "apagado", vezes: 0, opcional: true });
    expect(por(so, "em_analise").estado).toBe("atual");
    const pend = passosDoFunil([ev("poc_pending_approval", dia(3))], "assigned");
    expect(por(pend, "poc").estado).toBe("apagado");
  });

  it("POC ganha: acende com resultado won e conta POCs distintas por poc_id", () => {
    const passos = passosDoFunil(
      [
        ev("poc_started", dia(3), {}, { poc_id: "poc-1", criteria_count: 4 }),
        ev(
          "poc_accepted",
          dia(8),
          {},
          { poc_id: "poc-1", test_cases_approved: 8, test_cases_total: 10 },
        ),
      ],
      "in_analysis",
    );
    const p = por(passos, "poc");
    expect(p).toMatchObject({ estado: "aceso", resultado: "won", vezes: 1 });
    expect(chipsDoPasso(p)).toEqual(["Ganha", "8 de 10 casos de teste aprovados"]);
  });

  it("POC perdida: resultado lost, acesa, e NÃO é terminal", () => {
    const passos = passosDoFunil(
      [ev("poc_started", dia(3), {}, { poc_id: "a" }), ev("poc_lost", dia(8), {}, { poc_id: "a" })],
      "in_analysis",
    );
    const p = por(passos, "poc");
    expect(p).toMatchObject({ estado: "aceso", resultado: "lost" });
    expect(passos.some((x) => x.estado === "terminal")).toBe(false);
    expect(chipsDoPasso(p)[0]).toBe("Perdida");
  });

  it("duas POCs distintas viram ×2; sem poc_id conta as aberturas", () => {
    const comId = passosDoFunil(
      [
        ev("poc_started", dia(3), {}, { poc_id: "a" }),
        ev("poc_started", dia(4), {}, { poc_id: "b" }),
        ev("poc_accepted", dia(5), {}, { poc_id: "a" }),
      ],
      null,
    );
    expect(por(comId, "poc").vezes).toBe(2);
    const semId = passosDoFunil(
      [ev("poc_started", dia(3)), ev("poc_started", dia(4)), ev("poc_accepted", dia(5))],
      null,
    );
    expect(por(semId, "poc").vezes).toBe(2);
  });

  it("Precificação conta sheet_id distintos", () => {
    const passos = passosDoFunil(
      [
        ev("pricing_ready", dia(3), {}, { sheet_id: "s1" }),
        ev("pricing_ready", dia(4), {}, { sheet_id: "s1" }),
        ev("pricing_ready", dia(5), {}, { sheet_id: "s2" }),
      ],
      null,
    );
    expect(por(passos, "precificacao").vezes).toBe(2);
  });

  it("decisão do cliente: aceita (verde) e recusada (vermelho, não terminal)", () => {
    const aceita = por(
      passosDoFunil([ev("proposal_accepted", dia(9))], null),
      "decisao_do_cliente",
    );
    expect(aceita).toMatchObject({ estado: "aceso", resultado: "accepted" });
    expect(aceita.tom).toBeUndefined();
    const passos = passosDoFunil([ev("proposal_declined", dia(9))], "in_analysis");
    expect(por(passos, "decisao_do_cliente")).toMatchObject({
      estado: "aceso",
      resultado: "declined",
      tom: "vermelho",
    });
    expect(passos.some((x) => x.estado === "terminal")).toBe(false);
  });

  it("terminal vermelho: returned vira nó final Devolvida e ninguém é o atual", () => {
    const passos = passosDoFunil(
      [ev("assigned", dia(2)), ev("returned", dia(3), { actorName: "Eva" })],
      "returned",
    );
    const fim = passos[passos.length - 1];
    expect(fim).toMatchObject({
      chave: "devolvida",
      rotulo: "Devolvida",
      estado: "terminal",
      tom: "vermelho",
    });
    expect(fim?.ultimo?.actor_name).toBe("Eva");
    expect(passos.some((p) => p.estado === "atual")).toBe(false);
    expect(por(passos, "em_analise").estado).toBe("apagado");
  });

  it("terminal cinza: cancellation_ack vira Cancelada", () => {
    const passos = passosDoFunil(
      [ev("assigned", dia(2)), ev("cancellation_ack", dia(3))],
      "cancelled",
    );
    const fim = passos[passos.length - 1];
    expect(fim).toMatchObject({
      chave: "cancelada",
      rotulo: "Cancelada",
      estado: "terminal",
      tom: "cinza",
    });
    expect(passos.some((p) => p.estado === "atual")).toBe(false);
  });

  it("terminal pelo estado remoto quando o evento não chegou", () => {
    const devolvida = passosDoFunil([], "returned");
    expect(devolvida[devolvida.length - 1]).toMatchObject({ chave: "devolvida", ultimo: null });
    expect(passosDoFunil([], "cancelled").some((p) => p.chave === "cancelada")).toBe(true);
  });

  it("concluída acende o 11 e não sobra passo atual", () => {
    const passos = passosDoFunil(
      [
        ev("assigned", dia(2)),
        ev("in_analysis", dia(3)),
        ev("analysis_completed", dia(4)),
        ev("proposal_generated", dia(5)),
        ev("proposal_ready", dia(6)),
        ev("proposal_sent", dia(7)),
        ev("proposal_accepted", dia(8)),
        ev("completed", dia(9)),
      ],
      "completed",
    );
    expect(passos.every((p) => p.estado === "aceso")).toBe(true);
  });

  it("CRM-VIDEO2 D5: proposal_ready sem proposal_sent acende 'Entregue pelo Pre-Sales' (mesma regra do sino)", () => {
    const passos = passosDoFunil(
      [
        ev("assigned", dia(2)),
        ev("analysis_completed", dia(3)),
        ev("proposal_generated", dia(4)),
        ev("proposal_ready", dia(5)),
        ev("proposal_accepted", dia(6)),
      ],
      "proposal_accepted",
    );
    expect(por(passos, "enviada_ao_cliente").estado).toBe("aceso");
    expect(por(passos, "enviada_ao_cliente").vezes).toBe(1);
  });

  it("eventos sem details: ultimo.details é {} e não há chip nem 'undefined'", () => {
    const passos = passosDoFunil(
      [ev("assigned", dia(2)), ev("analysis_completed", dia(3)), ev("proposal_ready", dia(4))],
      null,
    );
    for (const p of passos) {
      expect(p.ultimo === null || typeof p.ultimo.details === "object").toBe(true);
      expect(JSON.stringify(chipsDoPasso(p))).not.toMatch(/undefined|null|NaN/);
      expect(chipsDoPasso(p)).toEqual([]);
    }
    expect(por(passos, "analise_ia").ultimo?.details).toEqual({});
  });

  it("details null ou aninhado vindo de fora não derruba", () => {
    const sujo = ev("analysis_completed", dia(3));
    (sujo as unknown as { details: unknown }).details = null;
    expect(por(passosDoFunil([sujo], null), "analise_ia").ultimo?.details).toEqual({});
  });

  it("nome desconhecido e eventos de atividade ficam fora do funil", () => {
    const base = passosDoFunil([ev("assigned", dia(2))], "assigned");
    const comRuido = passosDoFunil(
      [
        ev("assigned", dia(2)),
        ev("evento_do_futuro", dia(3)),
        ev("analysis_failed", dia(3)),
        ev("section_reanalyzed", dia(3)),
        ev("conformity_updated", dia(3)),
        ev("documents_added", dia(3)),
        ev("proposal_submitted", dia(3)),
        ev("proposal_step_approved", dia(3)),
        ev("proposal_rejected", dia(3)),
        ev("sla_breached", dia(3)),
        ev("requirements_review_reopened", dia(3)), // sem revisão antes: só timeline
        ev("project_canceled", dia(3)),
      ],
      "assigned",
    );
    expect(estados(comRuido)).toEqual(estados(base));
  });

  describe("requisitos revisados e editados depois (A7, decisão D8)", () => {
    const REVISTO = "Requisitos revisados";
    const EXTRA = "Revisão de requisitos reaberta"; // mesmo rótulo do catálogo (CRM-FINAL1 D9)

    it("só revisado: o passo opcional acende (×N com N≥2) e NÃO há passo extra", () => {
      const um = passosDoFunil(
        [
          ev("analysis_completed", dia(3)),
          ev("requirements_reviewed", dia(4), { actorName: "Ana" }),
        ],
        "in_analysis",
      );
      expect(um.map((p) => p.chave)).not.toContain("editados_apos_revisao");
      const revisto = por(um, "requisitos_revisados");
      expect(revisto).toMatchObject({ estado: "aceso", rotulo: REVISTO, vezes: 1, opcional: true });
      expect(revisto.ultimo?.actor_name).toBe("Ana");
      // vem logo depois da Análise por IA
      const chaves = um.map((p) => p.chave);
      expect(chaves.indexOf("requisitos_revisados")).toBe(chaves.indexOf("analise_ia") + 1);

      const dois = passosDoFunil(
        [ev("requirements_reviewed", dia(4)), ev("requirements_reviewed", dia(6))],
        "in_analysis",
      );
      expect(por(dois, "requisitos_revisados").vezes).toBe(2);
    });

    it("sem nenhum requirements_reviewed o passo opcional não aparece", () => {
      const passos = passosDoFunil([ev("analysis_completed", dia(3))], "in_analysis");
      expect(passos.map((p) => p.chave)).not.toContain("requisitos_revisados");
    });

    it("revisado e depois reopened: Requisitos revisados segue aceso e entra o passo âmbar logo depois", () => {
      const passos = passosDoFunil(
        [
          ev("analysis_completed", dia(3)),
          ev("requirements_reviewed", dia(4)),
          ev("requirements_review_reopened", dia(5), { actorName: "Bia" }, { origin: "edit" }),
        ],
        "in_analysis",
      );
      const chaves = passos.map((p) => p.chave);
      expect(chaves.indexOf("editados_apos_revisao")).toBe(
        chaves.indexOf("requisitos_revisados") + 1,
      );
      expect(por(passos, "requisitos_revisados").estado).toBe("aceso");
      const extra = por(passos, "editados_apos_revisao");
      expect(extra).toMatchObject({ rotulo: EXTRA, estado: "aceso", tom: "ambar", opcional: true });
      expect(extra.ultimo).toMatchObject({ occurred_at: dia(5), actor_name: "Bia" });
      expect(chipsDoPasso(extra)).toContain("Edição manual");
    });

    it("reopened e depois revisado de novo: o passo âmbar some e o ×N soma", () => {
      const passos = passosDoFunil(
        [
          ev("requirements_reviewed", dia(4)),
          ev("requirements_review_reopened", dia(5), {}, { origin: "analysis" }),
          ev("requirements_reviewed", dia(6)),
        ],
        "in_analysis",
      );
      expect(passos.map((p) => p.chave)).not.toContain("editados_apos_revisao");
      expect(por(passos, "requisitos_revisados").vezes).toBe(2);
    });

    it("reopened sem nenhum revisado antes: nada no funil", () => {
      const passos = passosDoFunil([ev("requirements_review_reopened", dia(5))], "in_analysis");
      const chaves = passos.map((p) => p.chave);
      expect(chaves).not.toContain("requisitos_revisados");
      expect(chaves).not.toContain("editados_apos_revisao");
    });
  });

  it("is_milestone não alimenta o funil", () => {
    const marco = passosDoFunil([ev("in_analysis", dia(3), { isMilestone: true })], null);
    const naoMarco = passosDoFunil([ev("in_analysis", dia(3), { isMilestone: false })], null);
    expect(estados(marco)).toEqual(estados(naoMarco));
  });
});

describe("chipsDoEvento", () => {
  it("rótulos humanos e plural", () => {
    expect(chipsDoEvento({ conformity_pct: 82.5, review_points: 1, proposal_version: 2 })).toEqual([
      "Conformidade 82,5%",
      "1 ponto a confirmar",
      "v2",
    ]);
    expect(chipsDoEvento({ review_points: 0 })).toEqual(["Nenhum ponto a confirmar"]);
  });

  it("chave desconhecida, tipo errado e vazio não geram chip", () => {
    expect(
      chipsDoEvento({ chave_nova: 3, conformity_pct: "82", review_points: Number.NaN }),
    ).toEqual([]);
    expect(chipsDoEvento(undefined)).toEqual([]);
    expect(chipsDoEvento({})).toEqual([]);
  });

  it("data de planned_end sem deslocar o dia pelo fuso", () => {
    expect(chipsDoEvento({ planned_end: "2026-12-01" })).toEqual(["Fim previsto 01/12/2026"]);
  });
});

describe("rótulos e nomes do contrato", () => {
  it("são 30 nomes, todos com rótulo", () => {
    expect(EVENTOS_DO_CONTRATO).toHaveLength(30);
    expect(new Set(EVENTOS_DO_CONTRATO).size).toBe(30);
    expect(rotuloDoEvento("proposal_discarded")).toBe("Proposta descartada no Pre-Sales");
    expect(rotuloDoEvento("requirements_review_reopened")).toBe("Revisão de requisitos reaberta");
    for (const nome of EVENTOS_DO_CONTRATO) expect(ROTULO_DO_EVENTO[nome]).toBeTruthy();
  });

  it("nome desconhecido usa o rótulo genérico, nunca a chave crua", () => {
    expect(rotuloDoEvento("evento_do_futuro")).toBe(ROTULO_DO_EVENTO_DESCONHECIDO);
    expect(rotuloDoEvento("constructor")).toBe(ROTULO_DO_EVENTO_DESCONHECIDO);
    expect(rotuloDoEvento("poc_lost")).toBe("POC aprovada: perdida");
  });
});
