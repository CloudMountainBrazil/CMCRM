import { describe, expect, it } from "vitest";
import type { AuditLogEntryDto } from "../api/audit.js";
import {
  HISTORICO_RESTRITO_DESCRICAO,
  HISTORICO_RESTRITO_TITULO,
  entradaDoHistorico,
} from "./historicoDeAuditoria.js";

/** Nada de referência a documento, papel técnico nem nome de coluna (snake_case) na tela. */
const TEXTO_TECNICO = /doc \d|§|org_admin|\b[a-z]+_[a-z_]+\b/;

function entrada(action: string, changes: AuditLogEntryDto["changes"]): AuditLogEntryDto {
  return {
    id: "a1",
    actorUserId: "u1",
    actorUserName: "Ana",
    action,
    entityTable: "opportunities",
    entityId: "o1",
    changes,
    createdAt: "2026-12-01T12:00:00.000Z",
  };
}

describe("Histórico das fichas em linguagem de negócio (HML58)", () => {
  it("o aviso de acesso restrito não cita documento nem papel técnico", () => {
    expect(`${HISTORICO_RESTRITO_TITULO} ${HISTORICO_RESTRITO_DESCRICAO}`).not.toMatch(
      TEXTO_TECNICO,
    );
  });

  const casos: [string, AuditLogEntryDto["changes"], string][] = [
    [
      "insert",
      { old: null, new: { stage_id: "x", owner_user_id: "y", expected_close_date: "2026-12-30" } },
      "Criação",
    ],
    [
      "update",
      {
        old: { next_action_at: null, status: "aberta" },
        new: { next_action_at: "2026-12-05", status: "ganha" },
      },
      "Edição",
    ],
    ["delete", { old: { name: "Contrato", origin: "formulario" }, new: null }, "Exclusão"],
    [
      "acao.sem.rotulo.cadastrado",
      { old: null, new: { campo_novo_qualquer: "valor_cru" } },
      "Evento do sistema",
    ],
  ];

  it.each(casos)("ação %s: ação, resumo e detalhe sem texto técnico", (action, changes, acao) => {
    const r = entradaDoHistorico(entrada(action, changes));
    expect(r.acao).toBe(acao);
    expect(`${r.acao} ${r.summary} ${r.title}`).not.toMatch(TEXTO_TECNICO);
  });

  it("o detalhe mostra o nome do campo em português e o valor traduzido", () => {
    const r = entradaDoHistorico(
      entrada("update", { old: { origin: "formulario" }, new: { origin: "indicacao" } }),
    );
    expect(r.title).toContain("Origem:");
  });

  /** CRM-FINAL1 D5: nada de "Outro campo" nem "(alterado)" sem dizer o campo e o valor; sem "…". */
  it("empresa: campo de cadastro tem rótulo e valor legível (lista, endereço, texto longo inteiro)", () => {
    const longo =
      "Cliente estratégico com contrato de manutenção anual e expansão prevista para 2027";
    const r = entradaDoHistorico(
      entrada("update", {
        old: { segment: "Saúde", partners: [], address: null, next_action: "Ligar" },
        new: {
          segment: "Energia",
          partners: ["Ana Souza", "Beto Lima"],
          address: { city: "Rio de Janeiro", state: "RJ" },
          next_action: longo,
        },
      }),
    );
    const texto = `${r.summary}\n${r.title}`;
    expect(texto).not.toContain("Outro campo");
    expect(texto).not.toContain("(alterado)");
    expect(texto).toContain("Segmento: Saúde → Energia");
    expect(texto).toContain("Sócios:");
    expect(texto).toContain("Ana Souza, Beto Lima");
    expect(texto).toContain("Endereço: — → Rio de Janeiro, RJ");
    expect(texto).toContain(longo);
    expect(texto).not.toContain("…");
  });

  it("oportunidade: o valor sai em reais, inteiro, com o rótulo do campo", () => {
    const r = entradaDoHistorico(
      entrada("update", {
        old: { value: "18000.5", deal_type: "nova_venda" },
        new: { value: "21500.75", deal_type: "renovacao" },
      }),
    );
    const resumo = r.summary.replace(/\u00a0/g, " ");
    expect(resumo).toContain("Valor: R$ 18.000,50 → R$ 21.500,75");
    expect(resumo).toContain("Tipo de negócio: Nova venda → Renovação");
  });
});
