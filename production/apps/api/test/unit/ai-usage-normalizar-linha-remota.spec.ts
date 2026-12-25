import { describe, expect, it } from "vitest";
import {
  linhasFaturadas,
  normalizarLinhaRemota,
} from "../../src/modules/billing/ai-usage.service.js";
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
    expect(resultado.key).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("CMCRM-036: nome AMBÍGUO ou sem usuário correspondente mantém a chave crua (fallback, nunca funde pessoas diferentes)", () => {
    const semResolucao = new Map<string, string>();
    const resultado = normalizarLinhaRemota("user", linha("Fulano Desconhecido"), semResolucao);
    expect(resultado.key).toBe("Fulano Desconhecido");
  });

  it("CMCRM-057: recorte 'task' não lista agente como tarefa: linha sem prefixo sistema: vira linha sem tarefa", () => {
    const resultado = normalizarLinhaRemota("task", linha("copiloto"), new Map());
    expect(resultado.key).toBeNull();
  });

  it("CMCRM-057: recorte 'task' retira o prefixo sistema: de tarefa de verdade, para casar com a chave que lerLocais() já usa", () => {
    const resultado = normalizarLinhaRemota(
      "task",
      linha("sistema:transcricao-reuniao"),
      new Map(),
    );
    expect(resultado.key).toBe("transcricao-reuniao");
  });

  it("linha sem chave (key: null) nunca é descartada nem reescrita, em nenhum recorte", () => {
    expect(normalizarLinhaRemota("task", linha(null), new Map()).key).toBeNull();
    expect(normalizarLinhaRemota("user", linha(null), new Map()).key).toBeNull();
  });

  it("recortes agent/trigger/provider passam a linha intacta (a canonicalização é só user/task)", () => {
    const original = linha("gestor-comercial");
    expect(normalizarLinhaRemota("agent", original, new Map())).toEqual(original);
  });
});

describe("linhasFaturadas: o recorte fecha com o total faturado", () => {
  const custo = (linhas: CmsaasUsageRow[]) =>
    linhas.reduce((soma, l) => soma + l.billed_cost_usd, 0);
  const com = (key: string | null, billed_cost_usd: number): CmsaasUsageRow => ({
    ...linha(key),
    billed_cost_usd,
  });

  it("por tarefa: chamada de agente ou avulsa vai para a linha sem tarefa, sem sumir da soma", () => {
    const linhas = linhasFaturadas(
      "task",
      [
        com("sistema:transcricao-reuniao", 0.008278),
        com("copiloto", 0.02),
        com("analise-ia", 0.007),
        com(null, 0.000954),
      ],
      new Map(),
    );
    expect(custo(linhas)).toBeCloseTo(0.036232, 9);
    expect(linhas.map((l) => l.key)).toEqual(["transcricao-reuniao", null]);
    expect(linhas[1]).toMatchObject({ calls: 3, input_tokens: 30, output_tokens: 15 });
  });

  it("por usuário: o nome e o id da mesma pessoa somam numa linha só, um não apaga o outro", () => {
    const linhas = linhasFaturadas(
      "user",
      [com("Maria Silva", 0.01), com("id-da-maria", 0.02)],
      new Map([["Maria Silva", "id-da-maria"]]),
    );
    expect(linhas).toHaveLength(1);
    expect(custo(linhas)).toBeCloseTo(0.03, 9);
  });

  it("valor ausente na linha remota conta como zero na soma, nunca NaN", () => {
    const semValores = { key: "copiloto" } as CmsaasUsageRow;
    for (const ordem of [
      [semValores, com(null, 0.01)],
      [com(null, 0.01), semValores],
    ]) {
      const [linhaSomada] = linhasFaturadas("task", ordem, new Map());
      expect(linhaSomada).toEqual({
        key: null,
        calls: 1,
        input_tokens: 10,
        output_tokens: 5,
        billed_cost_usd: 0.01,
      });
    }
  });
});
