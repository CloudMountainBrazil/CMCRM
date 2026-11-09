import { describe, expect, it } from "vitest";
import { normalizarLinhaRemota } from "../../src/modules/billing/ai-usage.service.js";
import type { CmsaasUsageRow } from "../../src/modules/billing/cmsaas-usage.client.js";

function linha(key: string | null, calls = 1): CmsaasUsageRow {
  return { key, calls, input_tokens: 10, output_tokens: 5, billed_cost_usd: 0.01 };
}

/**
 * CMCRM-036/057 (QA F2, 08/11/2026, unidade U-CRMB-07): `normalizarLinhaRemota` é o ponto
 * exato onde o merge por igualdade crua de `key` (CMSaaS x local) falhava — este teste é a
 * prova de que ele falha SEM a correção: revertendo a função para `return linha;` (o
 * comportamento anterior), os três casos abaixo voltam a falhar.
 */
describe("normalizarLinhaRemota", () => {
  it("CMCRM-036: recorte 'user' troca o NOME que o CMSaaS manda (actorRef) pelo id local, quando resolve um único usuário", () => {
    const idsPorNome = new Map([["Maria Silva", "11111111-1111-1111-1111-111111111111"]]);
    const resultado = normalizarLinhaRemota("user", linha("Maria Silva"), idsPorNome);
    expect(resultado?.key).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("CMCRM-036: nome AMBÍGUO ou sem usuário correspondente mantém a chave crua (fallback, nunca funde pessoas diferentes)", () => {
    const semResolucao = new Map<string, string>();
    const resultado = normalizarLinhaRemota("user", linha("Fulano Desconhecido"), semResolucao);
    expect(resultado?.key).toBe("Fulano Desconhecido");
  });

  it("CMCRM-057: recorte 'task' descarta linha sem prefixo sistema: (roteamento de modelo por agente, não é tarefa)", () => {
    const resultado = normalizarLinhaRemota("task", linha("copiloto"), new Map());
    expect(resultado).toBeNull();
  });

  it("CMCRM-057: recorte 'task' retira o prefixo sistema: de tarefa de verdade, para casar com a chave que lerLocais() já usa", () => {
    const resultado = normalizarLinhaRemota(
      "task",
      linha("sistema:transcricao-reuniao"),
      new Map(),
    );
    expect(resultado?.key).toBe("transcricao-reuniao");
  });

  it("linha sem chave (key: null) nunca é descartada nem reescrita, em nenhum recorte", () => {
    expect(normalizarLinhaRemota("task", linha(null), new Map())?.key).toBeNull();
    expect(normalizarLinhaRemota("user", linha(null), new Map())?.key).toBeNull();
  });

  it("recortes agent/trigger/provider passam a linha intacta (a canonicalização é só user/task)", () => {
    const original = linha("gestor-comercial");
    expect(normalizarLinhaRemota("agent", original, new Map())).toEqual(original);
  });
});
