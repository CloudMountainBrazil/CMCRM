import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import * as activities from "../src/activities.js";

// Prova do timer de 7 dias com o TestWorkflowEnvironment time-skipping do próprio SDK
// do Temporal: o workflow real (sevenDayFollowUpWorkflow, o mesmo código do worker de
// produção, sem nenhuma versão "curta" alternativa) é executado de verdade contra um
// servidor Temporal em memória que avança o relógio virtual automaticamente sempre que
// o workflow só está esperando um timer — não é um mock do resultado, é a forma
// documentada pelo próprio Temporal de testar timers de dias/semanas sem esperar de
// relógio real. Ver docs/adr para a prova complementar contra o servidor real (dev).
let testEnv: TestWorkflowEnvironment;

beforeAll(async () => {
  testEnv = await TestWorkflowEnvironment.createTimeSkipping();
}, 30_000);

afterAll(async () => {
  await testEnv?.teardown();
});

describe("sevenDayFollowUpWorkflow", () => {
  it("completa um timer real de 7 dias via time-skipping determinístico e executa a activity final", async () => {
    const { client, nativeConnection } = testEnv;
    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "seven-day-test",
      workflowsPath: new URL("../src/workflows.ts", import.meta.url).pathname,
      activities,
    });

    const result = await worker.runUntil(
      client.workflow.execute("sevenDayFollowUpWorkflow", {
        taskQueue: "seven-day-test",
        workflowId: "seven-day-test-wf",
        args: [{ organizationId: "org-teste", opportunityId: "opp-teste" }],
      }),
    );

    expect(result).toContain("follow-up enviado para oportunidade opp-teste");
  });
});
