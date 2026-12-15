import { describe, expect, it } from "vitest";
import {
  STATUS_DE_PROPOSTA,
  STATUS_NO_CRM,
  validarProposta,
  type StatusDeProposta,
} from "../../src/modules/presales-inbound/inbound-contract.js";
import {
  agruparPares,
  emparelharEstimativas,
  type LinhaParaKpi,
} from "../../src/modules/value-trail/value-trail.service.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — as duas regras desta fase que
 * são decidíveis sem banco nem rede, e que por HTTP custariam uma requisição por linha sem ficarem
 * mais verdadeiras: a leitura do contrato da proposta (D22/D23/D24) e o emparelhamento do KPI
 * (D21).
 *
 * O resto da fase é provado por execução real contra os dois produtos vivos — é lá que mora a
 * prova de que a proposta sai daqui e entra lá.
 */

const BASE = {
  presales_proposal_id: "prop_abc",
  version: 1,
  status: "approved",
  total_value: 1500.5,
  currency: "BRL",
  items: [
    {
      code: "SW-24P",
      description: "Switch 24 portas",
      quantity: 2,
      unit_price: 500.25,
      line_total: 1000.5,
    },
    { description: "Serviço de instalação", quantity: 1, unit_price: 500, line_total: 500 },
  ],
};

describe("cdc16 F4 — a leitura do contrato da proposta", () => {
  it("aceita o envelope mínimo e devolve os itens com e sem código", () => {
    const r = validarProposta(BASE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.items).toHaveLength(2);
    expect(r.valor.items[0].code).toBe("SW-24P");
    // Item sem código não é erro: ele entra solto do outro lado (D23).
    expect(r.valor.items[1].code).toBeUndefined();
    // `discount_percent` ausente é zero, e não `undefined`: a coluna do CRM é NOT NULL.
    expect(r.valor.items[1].discount_percent).toBe(0);
  });

  it("recusa versão zero e negativa — a versão endereça o upload do documento", () => {
    for (const version of [0, -1]) {
      const r = validarProposta({ ...BASE, version });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.erro.error).toBe("invalid_payload");
    }
  });

  it("recusa status fora do enum do contrato, dizendo quais valem", () => {
    const r = validarProposta({ ...BASE, status: "enviada" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.erro.details?.join(" ")).toContain("in_approval");
  });

  it("recusa item com quantidade, preço ou total negativos", () => {
    const r = validarProposta({
      ...BASE,
      items: [{ description: "x", quantity: -1, unit_price: 10, line_total: -10 }],
    });
    expect(r.ok).toBe(false);
  });

  it("recusa desconto fora de 0..100", () => {
    const r = validarProposta({
      ...BASE,
      items: [
        { description: "x", quantity: 1, unit_price: 10, line_total: 10, discount_percent: 140 },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it("recusa sha256 que não é sha256 — o hash é a identidade do arquivo", () => {
    const r = validarProposta({
      ...BASE,
      document: { filename: "p.pdf", mime_type: "application/pdf", sha256: "abc" },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.erro.details?.join(" ")).toContain("64 caracteres");
  });

  it("aceita documento declarado com sha256 válido", () => {
    const r = validarProposta({
      ...BASE,
      document: {
        filename: "proposta-v1.pdf",
        mime_type: "application/pdf",
        size_bytes: 1024,
        sha256: "a".repeat(64),
      },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.document?.sha256).toBe("a".repeat(64));
  });

  it("guarda valid_until como DATA CIVIL, sem virar instante", () => {
    const r = validarProposta({ ...BASE, valid_until: "2026-09-30" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // O texto do dia, e não um ISO com hora: converter e reformatar em outro fuso já recuou
    // vigência de contrato em um dia neste código.
    expect(r.valor.valid_until).toBe("2026-09-30");
  });

  it("recusa valid_until que não é uma data civil", () => {
    for (const valid_until of ["30/09/2026", "2026-09-30T00:00:00Z", "2026-13-40"]) {
      expect(validarProposta({ ...BASE, valid_until }).ok).toBe(false);
    }
  });

  it("recusa data de aprovação que `new Date()` aceitaria calada", () => {
    const r = validarProposta({
      ...BASE,
      approval: { approved_by: { name: "Ana" }, approved_at: "ontem" },
    });
    expect(r.ok).toBe(false);
  });

  it("aceita o carimbo de aprovação inteiro (D24)", () => {
    const r = validarProposta({
      ...BASE,
      approval: {
        approved_by: { name: "Ana", presales_user_id: "u_1" },
        approved_at: "2026-08-27T12:00:00Z",
        max_discount_percent: 22.5,
      },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.approval?.approved_by?.name).toBe("Ana");
    expect(r.valor.approval?.max_discount_percent).toBe(22.5);
  });

  it("aceita lista de itens vazia — proposta sem itens é pobre, não inválida", () => {
    expect(validarProposta({ ...BASE, items: [] }).ok).toBe(true);
  });

  it("recusa items ausente, que é diferente de vazio", () => {
    const semItens: Record<string, unknown> = { ...BASE };
    delete semItens.items;
    expect(validarProposta(semItens).ok).toBe(false);
  });
});

describe("cdc16 F4 — o mapa de status para o vocabulário do CRM", () => {
  it("cobre os oito estados do contrato, sem buraco", () => {
    for (const status of STATUS_DE_PROPOSTA) {
      expect(STATUS_NO_CRM[status]).toBeTruthy();
    }
  });

  it("NÃO transforma recusa interna em negócio perdido", () => {
    // `rejected` no Pre-Sales é a aprovação INTERNA recusada; `recusada` no CRM significa que o
    // CLIENTE não quis. Mapear um no outro diria ao vendedor que ele perdeu um negócio que
    // ninguém sequer apresentou.
    expect(STATUS_NO_CRM.rejected).not.toBe("recusada");
    expect(STATUS_NO_CRM.rejected).toBe("rascunho");
  });

  it("NÃO transforma validade vencida em recusa", () => {
    // A proposta chegou ao cliente e a validade passou sem resposta. Não é recusa.
    expect(STATUS_NO_CRM.expired).not.toBe("recusada");
    expect(STATUS_NO_CRM.expired).toBe("enviada");
  });

  it("leva `accepted` para 'aceita' e `sent` para 'enviada'", () => {
    expect(STATUS_NO_CRM.accepted).toBe("aceita");
    expect(STATUS_NO_CRM.sent).toBe("enviada");
  });

  it("os quatro estados de rascunho do outro lado não avançam o funil daqui", () => {
    const emRascunho: StatusDeProposta[] = ["draft", "approved", "revised", "rejected"];
    for (const status of emRascunho) expect(STATUS_NO_CRM[status]).toBe("rascunho");
  });
});

function linha(
  p: Partial<LinhaParaKpi> & { opportunity_id: string; new_value: number; source: string },
): LinhaParaKpi {
  return {
    stage_id: "st_1",
    stage_name: "Qualificação",
    changed_by_user_id: "u_1",
    changed_by_name: "Ana",
    ...p,
  };
}

describe("cdc16 F4 — o emparelhamento do KPI de estimativa contra realidade (D21)", () => {
  it("casa a última estimativa com a primeira correção que veio depois", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 100, source: "vendedor" }),
      linha({ opportunity_id: "o1", new_value: 120, source: "vendedor" }),
      linha({ opportunity_id: "o1", new_value: 150, source: "pricing" }),
    ]);
    expect(pares).toHaveLength(1);
    // 120, não 100: quem corrige o próprio palpite antes da resposta não errou duas vezes.
    expect(pares[0].estimado).toBe(120);
    expect(pares[0].realizado).toBe(150);
  });

  it("não conta uma segunda correção sem estimativa nova entre elas", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 100, source: "vendedor" }),
      linha({ opportunity_id: "o1", new_value: 150, source: "pricing" }),
      // A proposta revisou o número. Não é um segundo erro do vendedor.
      linha({ opportunity_id: "o1", new_value: 160, source: "proposal" }),
    ]);
    expect(pares).toHaveLength(1);
  });

  it("conta de novo quando o vendedor volta a estimar depois da correção", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 100, source: "vendedor" }),
      linha({ opportunity_id: "o1", new_value: 150, source: "pricing" }),
      linha({ opportunity_id: "o1", new_value: 200, source: "vendedor" }),
      linha({ opportunity_id: "o1", new_value: 250, source: "proposal" }),
    ]);
    expect(pares).toHaveLength(2);
    expect(pares[1].estimado).toBe(200);
  });

  it("ignora correção que chega sem estimativa nenhuma antes", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 150, source: "pricing" }),
    ]);
    expect(pares).toHaveLength(0);
  });

  it("não vaza estimativa de uma oportunidade para a correção de outra", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 100, source: "vendedor" }),
      linha({ opportunity_id: "o2", new_value: 150, source: "pricing" }),
    ]);
    expect(pares).toHaveLength(0);
  });

  it("atribui o par à etapa e ao autor da ESTIMATIVA, não da correção", () => {
    const pares = emparelharEstimativas([
      linha({
        opportunity_id: "o1",
        new_value: 100,
        source: "vendedor",
        stage_id: "st_q",
        stage_name: "Qualificação",
        changed_by_user_id: "u_ana",
        changed_by_name: "Ana",
      }),
      linha({
        opportunity_id: "o1",
        new_value: 150,
        source: "proposal",
        stage_id: "st_neg",
        stage_name: "Negociação",
        changed_by_user_id: null,
        changed_by_name: "Bruno (Pre-Sales)",
      }),
    ]);
    expect(pares[0].etapaRotulo).toBe("Qualificação");
    expect(pares[0].vendedorRotulo).toBe("Ana");
  });

  it("trata `ia` como estimativa, e não como conta feita", () => {
    const pares = emparelharEstimativas([
      linha({ opportunity_id: "o1", new_value: 100, source: "ia" }),
      linha({ opportunity_id: "o1", new_value: 90, source: "pricing" }),
    ]);
    expect(pares).toHaveLength(1);
    expect(pares[0].estimado).toBe(100);
  });

  it("agrupa e calcula o desvio em pontos percentuais, com sinal", () => {
    const linhas = agruparPares(
      [
        {
          estimado: 100,
          realizado: 150,
          etapaChave: "a",
          etapaRotulo: "A",
          vendedorChave: "v",
          vendedorRotulo: "V",
        },
        {
          estimado: 100,
          realizado: 50,
          etapaChave: "a",
          etapaRotulo: "A",
          vendedorChave: "v",
          vendedorRotulo: "V",
        },
      ],
      (p) => p.etapaChave,
      (p) => p.etapaRotulo,
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0].oportunidades).toBe(2);
    expect(linhas[0].estimado).toBe(200);
    expect(linhas[0].realizado).toBe(200);
    // Somas iguais: o desvio é zero, e os dois erros em direções opostas se cancelam — que é
    // exatamente o que "desvio médio" significa, e por isso o número de PARES vai junto na tela.
    expect(linhas[0].desvioPercentual).toBe(0);
  });

  it("devolve desvio nulo quando o estimado é zero, em vez de dividir por zero", () => {
    const linhas = agruparPares(
      [
        {
          estimado: 0,
          realizado: 500,
          etapaChave: "a",
          etapaRotulo: "A",
          vendedorChave: "v",
          vendedorRotulo: "V",
        },
      ],
      (p) => p.etapaChave,
      (p) => p.etapaRotulo,
    );
    expect(linhas[0].desvioPercentual).toBeNull();
  });
});
