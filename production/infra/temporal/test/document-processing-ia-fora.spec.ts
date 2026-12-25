import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentProcessingWorkflow } from "../src/workflows.js";

const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

/** 25/12/2026: a IA fora não pode apagar o veredito do antivírus. */
describe("documentProcessingWorkflow com a IA fora", () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  }, 300_000);

  afterAll(async () => {
    await env?.teardown();
  });

  it("grava 'falha' mantendo scanVerdict 'clean'", async () => {
    const gravados: { status: string; scanVerdict: string }[] = [];
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-doc-ia-fora",
      workflowsPath,
      activities: {
        scanDocumentActivity: async () => ({ verdict: "clean" }),
        extractAndChunkDocumentActivity: async () => ({ numPages: 1, chunks: [] }),
        embedDocumentChunksActivity: async () => {
          throw new Error("A IA está indisponível");
        },
        persistDocumentResultActivity: async (i: { status: string; scanVerdict: string }) => {
          gravados.push(i);
        },
      },
    });

    await expect(
      worker.runUntil(
        env.client.workflow.execute(documentProcessingWorkflow, {
          workflowId: "test-doc-ia-fora",
          taskQueue: "test-doc-ia-fora",
          args: [{ organizationId: "o", documentId: "d", storageKey: "k" }],
        }),
      ),
    ).rejects.toThrow();
    expect(gravados).toMatchObject([{ status: "falha", scanVerdict: "clean" }]);
  });
});
