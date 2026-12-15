import { describe, expect, it } from "vitest";
import {
  avaliarOrdem,
  MARCO_POR_PADRAO,
  MARCOS_FORTES,
  TRANSICAO,
  tituloDoMarco,
  validarEstadoDoProjeto,
  validarEvento,
  EVENTOS,
} from "../../src/modules/presales-inbound/inbound-contract.js";
import { hashDoCorpo } from "../../src/modules/presales-inbound/inbound-idempotency.js";

/**
 * F3 do doc 16 — o que só a unidade prova.
 *
 * A prova por execução real (`infra/temporal/scripts/cdc16-f3-prova.ts`) exercita o caminho
 * inteiro contra o PreSales vivo, e é ela que responde por "isto funciona". O que ela NÃO faz é
 * varrer a máquina de estados par a par: são 28 eventos por 6 estados, e provar isso por HTTP
 * seria 84 requisições para conferir uma tabela de decisão. Aqui é barato, e é o lugar certo.
 */

describe("cdc16 F3 — a ordem dos eventos", () => {
  it("a fila sem dono aceita ser assumida, e nada mais que pule etapa", () => {
    expect(avaliarOrdem("queued", "assigned")).toBe("aplicar");
    expect(avaliarOrdem("queued", "cancellation_ack")).toBe("aplicar");
    expect(avaliarOrdem("queued", "in_analysis")).toBe("fora_de_ordem");
    expect(avaliarOrdem("queued", "returned")).toBe("fora_de_ordem");
    expect(avaliarOrdem("queued", "completed")).toBe("fora_de_ordem");
  });

  it("estado nulo conta como `queued` — é a demanda entregue que o CRM ainda não reconciliou", () => {
    expect(avaliarOrdem(null, "assigned")).toBe("aplicar");
    expect(avaliarOrdem(null, "completed")).toBe("fora_de_ordem");
  });

  it("repetir a mesma transição NÃO é erro: é um fato que já é verdade", () => {
    expect(avaliarOrdem("assigned", "assigned")).toBe("repetido");
    expect(avaliarOrdem("in_analysis", "in_analysis")).toBe("repetido");
    // `reassigned` é a exceção: `assigned` → `assigned` com outra pessoa é fato novo.
    expect(avaliarOrdem("assigned", "reassigned")).toBe("aplicar");
  });

  it("`reassigned` também vale durante a análise e é recusado em estado terminal", () => {
    expect(avaliarOrdem("in_analysis", "reassigned")).toBe("aplicar");
    for (const terminal of ["returned", "cancelled", "completed"] as const) {
      expect(avaliarOrdem(terminal, "reassigned")).toBe("fora_de_ordem");
    }
  });

  it("estado terminal não volta atrás, por nenhum caminho", () => {
    for (const terminal of ["returned", "cancelled", "completed"] as const) {
      for (const evento of EVENTOS) {
        const veredito = avaliarOrdem(terminal, evento);
        if (TRANSICAO[evento] === null) {
          // Atividade continua entrando na timeline: uma proposta aceita depois de a demanda
          // concluída é história legítima, e escondê-la não ajudaria ninguém.
          expect(veredito).toBe("aplicar");
        } else if (TRANSICAO[evento] === terminal) {
          expect(veredito).toBe("repetido");
        } else {
          expect(veredito).toBe("fora_de_ordem");
        }
      }
    }
  });

  it("atividade nunca é fora de ordem, em estado nenhum", () => {
    const atividades = EVENTOS.filter((e) => TRANSICAO[e] === null);
    expect(atividades.length).toBeGreaterThan(0);
    for (const estado of ["queued", "assigned", "in_analysis", "completed"] as const) {
      for (const atividade of atividades) {
        expect(avaliarOrdem(estado, atividade)).toBe("aplicar");
      }
    }
  });

  it("todo evento do contrato tem transição declarada e padrão de marco", () => {
    for (const evento of EVENTOS) {
      expect(TRANSICAO).toHaveProperty(evento);
      expect(typeof MARCO_POR_PADRAO[evento]).toBe("boolean");
      expect(tituloDoMarco(evento, "Oportunidade X")).toContain("Oportunidade X");
    }
  });

  it("os três marcos fortes são os do §2.8, e são marcos por padrão", () => {
    expect([...MARCOS_FORTES].sort()).toEqual(["cancellation_ack", "proposal_ready", "returned"]);
    for (const forte of MARCOS_FORTES) {
      expect(MARCO_POR_PADRAO[forte as keyof typeof MARCO_POR_PADRAO]).toBe(true);
    }
  });
});

describe("cdc16 F3 — a validação do evento", () => {
  const agora = new Date().toISOString();

  it("aceita o mínimo do contrato e deriva o marco", () => {
    const r = validarEvento({ event: "assigned", occurred_at: agora });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.is_milestone).toBe(true);
      expect(r.valor.occurred_at).toBe(agora);
    }
  });

  it("respeita o is_milestone declarado por quem chama", () => {
    const r = validarEvento({ event: "assigned", occurred_at: agora, is_milestone: false });
    expect(r.ok && r.valor.is_milestone).toBe(false);
  });

  it("recusa evento fora do catálogo com erro próprio (unknown_event, obra 2 A3)", () => {
    const r = validarEvento({ event: "assumida", occurred_at: agora });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro).toMatchObject({ error: "unknown_event", event: "assumida" });
  });

  it("recusa data que `new Date` aceitaria calada", () => {
    for (const ruim of ["ontem", "", null, 42]) {
      const r = validarEvento({ event: "assigned", occurred_at: ruim });
      expect(r.ok).toBe(false);
    }
  });

  it("exige motivo na devolução — sem ele o vendedor não sabe o que corrigir", () => {
    expect(validarEvento({ event: "returned", occurred_at: agora }).ok).toBe(false);
    expect(
      validarEvento({ event: "returned", occurred_at: agora, reason: "faltou o quantitativo" }).ok,
    ).toBe(true);
  });

  it("exige nome no ator, e nunca inventa um", () => {
    expect(validarEvento({ event: "assigned", occurred_at: agora, actor: {} }).ok).toBe(false);
    const r = validarEvento({
      event: "assigned",
      occurred_at: agora,
      actor: { name: "Alguém", presales_user_id: "u1" },
    });
    expect(r.ok && r.valor.actor?.presales_user_id).toBe("u1");
  });

  it("a medição de tempo só entra quando é inteiro", () => {
    const bom = validarEvento({
      event: "assigned",
      occurred_at: agora,
      elapsed: { since_sent_seconds: 90 },
    });
    expect(bom.ok && bom.valor.elapsed_since_sent_seconds).toBe(90);
    expect(
      validarEvento({ event: "assigned", occurred_at: agora, elapsed: { since_sent_seconds: 1.5 } })
        .ok,
    ).toBe(false);
  });

  it("corpo que não é objeto é recusado antes de qualquer leitura de campo", () => {
    for (const ruim of [null, "texto", 42, ["lista"]]) {
      expect(validarEvento(ruim).ok).toBe(false);
    }
  });
});

describe("cdc16 F3 — a validação do estado do projeto", () => {
  it("exige projeto e status do enum", () => {
    expect(validarEstadoDoProjeto({ status: "draft" }).ok).toBe(false);
    expect(validarEstadoDoProjeto({ presales_project_id: "p1", status: "andando" }).ok).toBe(false);
    expect(validarEstadoDoProjeto({ presales_project_id: "p1", status: "draft" }).ok).toBe(true);
  });

  it("risco sem descrição não entra, e severidade fora da régua é recusada", () => {
    const semDescricao = validarEstadoDoProjeto({
      presales_project_id: "p1",
      status: "draft",
      technical_risks: [{ severity: "alta" }],
    });
    expect(semDescricao.ok).toBe(false);
    const severidadeErrada = validarEstadoDoProjeto({
      presales_project_id: "p1",
      status: "draft",
      technical_risks: [{ description: "x", severity: "critica" }],
    });
    expect(severidadeErrada.ok).toBe(false);
  });

  it("lista de riscos ausente vira lista vazia, e não `undefined`", () => {
    const r = validarEstadoDoProjeto({ presales_project_id: "p1", status: "draft" });
    expect(r.ok && r.valor.technical_risks).toEqual([]);
  });

  it("valor em trabalho exige número, e a moeda tem padrão", () => {
    expect(
      validarEstadoDoProjeto({
        presales_project_id: "p1",
        status: "draft",
        working_value: { amount: "muito" },
      }).ok,
    ).toBe(false);
    const r = validarEstadoDoProjeto({
      presales_project_id: "p1",
      status: "draft",
      working_value: { amount: 1000 },
    });
    expect(r.ok && r.valor.working_value?.currency).toBe("BRL");
  });
});

describe("cdc16 F3 — o hash que separa retentativa de erro de integração", () => {
  it("o mesmo corpo dá o mesmo hash, e um campo a mais dá outro", () => {
    const corpo = { event: "assigned", occurred_at: "2026-08-27T10:00:00.000Z" };
    expect(hashDoCorpo(corpo)).toBe(hashDoCorpo({ ...corpo }));
    expect(hashDoCorpo({ ...corpo, note: "x" })).not.toBe(hashDoCorpo(corpo));
  });

  it("objeto aninhado muda o hash — não é o defeito do replacer array (CDC14-F2-001)", () => {
    // `JSON.stringify(x, Object.keys(x).sort())` serializaria os dois como iguais. Aqui não há
    // replacer, e a diferença aparece — que é o que a idempotência precisa enxergar.
    const a = hashDoCorpo({ event: "x", actor: { name: "A" } });
    const b = hashDoCorpo({ event: "x", actor: { name: "B" } });
    expect(a).not.toBe(b);
  });
});

describe("cdc16 F5 — o prazo que viaja no evento (D19)", () => {
  const agora = new Date().toISOString();

  it("o campo é OPCIONAL: uma instalação sem SLA não o manda, e isso é conforme", () => {
    // Toda instalação até a F5 está neste estado. Exigir o campo recusaria um
    // cliente que segue o contrato à risca.
    const r = validarEvento({ event: "assigned", occurred_at: agora });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.valor.due_at).toBeUndefined();
  });

  it("quando vem, é validado como instante — e não copiado como veio", () => {
    const r = validarEvento({
      event: "assigned",
      occurred_at: agora,
      due_at: "2026-09-01T14:00:00.000Z",
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.valor.due_at).toBe("2026-09-01T14:00:00.000Z");
  });

  it("data que `new Date()` aceitaria calada é recusada aqui", () => {
    // Sem isto, um "2026-13-40" viraria "Invalid Date" na tela do vendedor
    // muito depois, longe de quem o mandou.
    for (const ruim of ["2026-13-40", "amanhã", "1758000000"]) {
      expect(validarEvento({ event: "assigned", occurred_at: agora, due_at: ruim }).ok).toBe(false);
    }
  });

  it("`sla_breached` é marco por padrão, é atividade no ciclo, e tem título próprio", () => {
    // As três coisas juntas: ele avisa o vendedor (marco), NÃO move a demanda
    // (uma demanda em análise que estourou o prazo continua em análise) e o
    // aviso diz o que aconteceu em vez de "evento sla_breached".
    expect(EVENTOS).toContain("sla_breached");
    expect(MARCO_POR_PADRAO.sla_breached).toBe(true);
    expect(TRANSICAO.sla_breached).toBeNull();
    expect(tituloDoMarco("sla_breached", "Pregão 12/2026")).toContain("prazo");
    // E NÃO é marco forte: prazo vencido avisa no CRM, e não tira ninguém do
    // trabalho com e-mail — os três fortes continuam sendo os do §2.8.
    expect(MARCOS_FORTES.has("sla_breached")).toBe(false);
  });
});

/**
 * Item 18 do catálogo Reforma CloudMountain — a resposta do CLIENTE.
 *
 * O que estes testes travam é a DISTINÇÃO entre os dois "recusou". Um teste que só afirmasse que
 * `proposal_declined` é aceito continuaria verde se alguém, um dia, decidisse fazer os dois nomes
 * apontarem para o mesmo rótulo ou a mesma cor — que é exatamente o erro que o dono pediu para
 * evitar. Por isso cada caso abaixo compara o par, em vez de olhar o novo sozinho.
 */
describe("item 18 — a resposta do cliente é um evento próprio", () => {
  const agora = new Date().toISOString();

  it("aceita `proposal_declined` como evento do contrato", () => {
    const r = validarEvento({ event: "proposal_declined", occurred_at: agora });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.valor.event).toBe("proposal_declined");
  });

  it("NÃO é o mesmo evento que `proposal_rejected` — os dois existem, separados", () => {
    expect(EVENTOS).toContain("proposal_declined");
    expect(EVENTOS).toContain("proposal_rejected");
    expect(EVENTOS.filter((e) => e === "proposal_declined")).toHaveLength(1);
  });

  it("o par positivo já existia e continua existindo", () => {
    expect(EVENTOS).toContain("proposal_accepted");
    const r = validarEvento({ event: "proposal_accepted", occurred_at: agora });
    expect(r.ok).toBe(true);
  });

  it("não mexe no estado da demanda: a de pré-vendas já acabou quando a proposta saiu", () => {
    expect(TRANSICAO.proposal_declined).toBeNull();
    expect(TRANSICAO.proposal_accepted).toBeNull();
  });

  it("ganhar e perder pesam igual: os dois são atividade, nunca um marco e o outro não", () => {
    expect(MARCO_POR_PADRAO.proposal_declined).toBe(MARCO_POR_PADRAO.proposal_accepted);
  });

  it("não vira e-mail: `MARCOS_FORTES` continua sendo só os três do §2.8", () => {
    expect(MARCOS_FORTES.has("proposal_declined")).toBe(false);
    expect(MARCOS_FORTES.has("proposal_accepted")).toBe(false);
  });

  it("o aviso diz QUEM recusou — senão não haveria como distinguir do outro", () => {
    const doCliente = tituloDoMarco("proposal_declined", "Oportunidade X");
    const interno = tituloDoMarco("proposal_rejected", "Oportunidade X");
    expect(doCliente).not.toBe(interno);
    expect(doCliente.toLowerCase()).toContain("cliente");
  });
});
