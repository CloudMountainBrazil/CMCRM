import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "./activities.js";

const { runDocumentPipelineActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
});

/**
 * Workflow real de processamento de documento (upload já feito antes do start -> storage ->
 * scan -> extração -> chunking -> embeddings). Prova do critério backend-first (doc 09 §1) para
 * ESTE spike: iniciado por um cliente que encerra o processo logo em seguida
 * (scripts/start-document-pipeline.ts, mesmo padrão do ADR 0003 §3.3), reconectado depois por um
 * processo NOVO (scripts/check-document-pipeline.ts) que só lê o resultado do histórico do
 * servidor Temporal - nenhum estado da pipeline vive na memória de nenhum cliente.
 */
export async function documentProcessingWorkflow(input: activities.DocumentPipelineInput): Promise<activities.DocumentPipelineResult> {
  return runDocumentPipelineActivity(input);
}
