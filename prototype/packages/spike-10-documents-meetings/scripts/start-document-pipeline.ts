import "dotenv/config";
import { readFile } from "node:fs/promises";
import { makeClient, TASK_QUEUE } from "../src/workflows/client-helper.js";

// Este script inicia o workflow e SAI IMEDIATAMENTE (process.exit), simulando de proposito o
// encerramento do processo cliente/aba do navegador logo apos o start - mesma prova literal do
// ADR 0003 SS3.3, aplicada aqui a pipeline REAL deste spike (storage -> scan -> extracao ->
// chunking -> embeddings), nao a um timer generico reaproveitado do Spike 4.
async function main() {
  const client = await makeClient();
  const pdfData = await readFile("data/fixture.pdf");
  const workflowId = `document-pipeline-proof-${Date.now()}`;

  const handle = await client.workflow.start("documentProcessingWorkflow", {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [
      {
        organizationId: "org-backend-first-proof",
        documentKey: `docs/${workflowId}.pdf`,
        base64Pdf: pdfData.toString("base64"),
        declaredMimeType: "application/pdf",
      },
    ],
  });

  console.log(JSON.stringify({ workflowId: handle.workflowId, runId: handle.firstExecutionRunId }));
  console.log(`[start-document-pipeline] workflow iniciado, processo cliente encerra agora (PID ${process.pid}).`);
  process.exit(0);
}

main();
