import { describe, expect, it } from "vitest";
import { AGENT_CATALOG } from "../../../apps/api/src/modules/ai-agents/agent-catalog.js";
import { AGENT_RUNTIME_CATALOG } from "../src/ai/agent-catalog.js";
import { AGENT_TASK_TYPE } from "../src/ai/model-catalog.js";

/**
 * Fase 2 (doc 14 §2 item 12) — **catálogos duplicados sincronizados**.
 *
 * O CMCRM tem dois catálogos de agentes por uma razão estrutural: o runtime roda no worker do
 * Temporal (`infra/temporal`), processo separado sem acesso ao container de DI do NestJS, e a
 * Administração lê o catálogo da API (`apps/api`). A duplicação é deliberada — o que não pode
 * é DIVERGIR em silêncio, que foi exatamente o achado: `list_opportunity_activities` era
 * anunciada pela API, exibida na tela "Habilidades e ferramentas", e não existia no runtime.
 * O usuário via uma ferramenta que o agente nunca teve.
 *
 * Este teste é a trava. Ele não impede a duplicação (que é uma decisão de arquitetura), impede
 * a divergência.
 */
describe("paridade entre o catálogo de agentes da API e o do runtime", () => {
  const runtimeByKey = new Map(AGENT_RUNTIME_CATALOG.map((agent) => [agent.key, agent]));

  it("todo agente anunciado pela API existe no runtime", () => {
    const missing = AGENT_CATALOG.filter((agent) => !runtimeByKey.has(agent.key)).map((agent) => agent.key);
    expect(missing).toEqual([]);
  });

  it("toda tool anunciada pela API é oferecida pelo runtime ao mesmo agente", () => {
    const divergences: Array<{ agent: string; anunciadaNaApi: string[]; oferecidaNoRuntime: string[] }> = [];
    for (const apiAgent of AGENT_CATALOG) {
      const runtimeAgent = runtimeByKey.get(apiAgent.key);
      if (!runtimeAgent) continue;
      const apiTools = [...apiAgent.tools].sort();
      const runtimeTools = [...runtimeAgent.tools].sort();
      if (apiTools.join(",") !== runtimeTools.join(",")) {
        divergences.push({ agent: apiAgent.key, anunciadaNaApi: apiTools, oferecidaNoRuntime: runtimeTools });
      }
    }
    expect(divergences).toEqual([]);
  });

  it("todo agente do runtime tem um tipo de tarefa (e portanto um modelo) definido", () => {
    // Sem isto, um agente novo cairia silenciosamente no `DEFAULT_TASK_TYPE` (extração, o
    // modelo mais barato) — que é justamente o defeito que a Fase 2 corrigiu: "TODA tarefa
    // usa o mesmo modelo barato" (doc 14 §2).
    const semClassificacao = AGENT_RUNTIME_CATALOG.filter((agent) => !(agent.key in AGENT_TASK_TYPE)).map((agent) => agent.key);
    expect(semClassificacao).toEqual([]);
  });
});
