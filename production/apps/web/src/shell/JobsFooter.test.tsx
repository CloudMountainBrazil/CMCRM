import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { groupBatchJobs, JobsFooter } from "./JobsFooter.js";
import type { ActiveBatchJobDto } from "../api/jobs.js";
import type { ShellUser } from "./useSession.js";

/**
 * Tarefa B3 (rodapé permanente): `JobsFooter` passou a chamar `listActiveJobs()` mesmo sendo
 * testado fora do resto do shell — mockado igual `TodayPage.test.tsx` mocka `getTodayOverview`,
 * resolvendo vazio para não depender de rede nem afetar o timing da asserção (o estado inicial
 * já é `{ batchJobs: [], aiJobs: [] }`, então a primeira renderização já mostra o rodapé vazio
 * de jobs antes mesmo da promise resolver).
 */
vi.mock("../api/jobs.js", () => ({
  listActiveJobs: vi.fn().mockResolvedValue({ batchJobs: [], aiJobs: [] }),
}));

const USUARIO_TESTE: ShellUser = {
  id: "user-1",
  name: "Ana Souza",
  email: "ana.souza@empresa.com",
  role: "org_admin",
  phone: null,
  jobTitle: null,
};

/**
 * **Fase 1 do doc 19, entregável 6 — o rodapé agrupa as execuções por TIPO.**
 *
 * A captura da Fase 0 registrou quatro barras idênticas de "Sincronização de e-mail (IMAP)"
 * empilhadas, paradas em zero, ocupando boa parte da tela em 360px. Duas causas, uma em cada
 * camada: o `JobsService` não expirava execução abandonada (medido: 3 linhas `imap_poll`
 * presas em `em_execucao` desde 13, 14 e 16/08), e o rodapé desenhava uma barra por LINHA de
 * `job_runs` em vez de uma por tipo.
 */
function job(overrides: Partial<ActiveBatchJobDto> = {}): ActiveBatchJobDto {
  return {
    id: crypto.randomUUID(),
    kind: "imap_poll",
    status: "em_execucao",
    totalSteps: 4,
    completedSteps: 1,
    percent: 25,
    detail: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    ...overrides,
  };
}

describe("groupBatchJobs", () => {
  it("quatro execuções do mesmo tipo viram UMA linha, com a contagem", () => {
    const groups = groupBatchJobs([job(), job(), job(), job()]);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.kind).toBe("imap_poll");
    expect(groups[0]!.runs).toBe(4);
  });

  it("o percentual do grupo soma as ETAPAS, não a média dos percentuais", () => {
    // Um poll de 1 etapa concluída (100%) ao lado de uma varredura de 1000 etapas com 100
    // feitas (10%). A média diria 55%; as etapas dizem 101/1001 ≈ 10% — que é a verdade.
    const groups = groupBatchJobs([
      job({ kind: "sla_sweep", totalSteps: 1, completedSteps: 1, percent: 100 }),
      job({ kind: "sla_sweep", totalSteps: 1000, completedSteps: 100, percent: 10 }),
    ]);

    expect(groups[0]!.completedSteps).toBe(101);
    expect(groups[0]!.totalSteps).toBe(1001);
    expect(groups[0]!.percent).toBe(10);
  });

  it("um tipo com execução em curso e outra já concluída continua em curso", () => {
    const groups = groupBatchJobs([
      job({ status: "concluido", completedSteps: 4, percent: 100 }),
      job({ status: "em_execucao", completedSteps: 1, percent: 25 }),
    ]);

    expect(groups[0]!.status).toBe("em_execucao");
    expect(groups[0]!.completedSteps).toBe(5);
  });

  it("uma falha contamina o grupo — o pior desfecho é o que interessa", () => {
    const groups = groupBatchJobs([
      job({ status: "concluido", completedSteps: 4 }),
      job({ status: "falhou", completedSteps: 2 }),
    ]);

    expect(groups[0]!.status).toBe("falhou");
    expect(groups[0]!.failed).toBe(1);
  });

  it("grupo inteiramente concluído marca 100% mesmo quando as linhas não contam etapas", () => {
    // Caso real de `calendar_poll`, que grava `total_steps = 0`: sem tratamento, o grupo
    // concluído voltaria 0% e a barra andaria para trás no fim.
    const groups = groupBatchJobs([
      job({ kind: "calendar_poll", status: "concluido", totalSteps: 0, completedSteps: 0 }),
    ]);

    expect(groups[0]!.percent).toBe(100);
    expect(groups[0]!.totalSteps).toBe(0);
  });

  it("tipos diferentes continuam sendo linhas diferentes, em ordem estável", () => {
    const groups = groupBatchJobs([
      job({ kind: "sla_sweep" }),
      job({ kind: "imap_poll" }),
      job({ kind: "calendar_poll" }),
    ]);

    expect(groups.map((group) => group.label)).toEqual([
      "Sincronização de calendário",
      "Sincronização de e-mail (IMAP)",
      "Varredura de SLA",
    ]);
  });
});

describe("JobsFooter", () => {
  /**
   * Tarefa B3 — o item AFIRMATIVO: até aqui, sem job ativo, `if (batchGroups.length === 0 &&
   * aiGroups.length === 0) return null;` fazia o componente inteiro sumir. Agora o rodapé é
   * PERMANENTE — sem nenhum job, ele continua no ar e mostra quem está logado.
   */
  it("sem nenhum job ativo, o rodapé renderiza e mostra a sessão", () => {
    render(<JobsFooter user={USUARIO_TESTE} />);

    expect(screen.getByText("Ana Souza · Administrador")).toBeInTheDocument();
  });
});
