import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meetingProcessingWorkflow } from "../src/workflows.js";

/** Gravação de reunião só se transcreve (IA paga, conteúdo enviado fora) depois do antivírus aprovar. */
const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

describe("gravação de reunião e antivírus", () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  }, 300_000);

  afterAll(async () => {
    await env?.teardown();
  });

  async function processar(caso: string, antivirus: () => Promise<{ verdict: string }>) {
    const chamadas: string[] = [];
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: caso,
      workflowsPath,
      activities: {
        scanDocumentActivity: antivirus,
        transcribeMeetingRecordingActivity: async () => {
          chamadas.push("transcricao");
          return { text: "ata", provider: "teste" };
        },
        generateMeetingBriefingActivity: async () => ({ summary: "resumo", actionItems: [] }),
        persistMeetingResultActivity: async (i: { status: string }) => {
          chamadas.push(i.status);
        },
      },
    });
    await worker.runUntil(
      env.client.workflow
        .execute(meetingProcessingWorkflow, {
          workflowId: caso,
          taskQueue: caso,
          args: [{ organizationId: "o", meetingId: "m", storageKey: "k", declaredMimeType: "audio/wav", title: "t", attendeeNames: [] }],
        })
        .catch(() => undefined),
    );
    return chamadas;
  }

  it.each(["infected", "error"])("veredito %s: não transcreve", async (verdict) => {
    expect(await processar(`gravacao-${verdict}`, async () => ({ verdict }))).toEqual(["falha"]);
  });

  it("antivírus fora do ar: não transcreve", async () => {
    const chamadas = await processar("gravacao-sem-antivirus", async () => {
      throw new Error("clamd não respondeu");
    });
    expect(chamadas).not.toContain("transcricao");
    expect(chamadas).not.toContain("processada");
  });

  it("aprovado: transcreve", async () => {
    expect(await processar("gravacao-limpa", async () => ({ verdict: "clean" }))).toEqual(["transcricao", "processada"]);
  });
});
