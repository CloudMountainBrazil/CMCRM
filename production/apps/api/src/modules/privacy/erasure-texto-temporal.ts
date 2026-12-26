import { Logger } from "@nestjs/common";
import { Connection, WorkflowClient } from "@temporalio/client";

const logger = new Logger("LimpezaDeTexto");
let cliente: Promise<WorkflowClient> | undefined;

/**
 * Inicia (ou reinicia) no worker a troca de texto em segundo plano. Só ids. Um trabalho tem um
 * workflow só; pedir de novo enquanto roda não duplica. Falhar aqui não desfaz a eliminação: o
 * trabalho fica `pendente`, visível na tela, com o botão de continuar.
 */
export async function iniciarLimpezaDeTexto(organizationId: string, jobId: string): Promise<void> {
  try {
    cliente ??= Connection.connect({
      address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
      connectTimeout: "5s",
    }).then(
      (connection) =>
        new WorkflowClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" }),
    );
    await (
      await cliente
    ).start("erasureTextWorkflow", {
      taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? "cmcrm-prod-crm",
      workflowId: `erasure-text-${jobId}`,
      args: [{ organizationId, jobId }],
    });
  } catch (erro) {
    if ((erro as Error).name === "WorkflowExecutionAlreadyStartedError") return;
    cliente = undefined;
    logger.error(`não foi possível iniciar a limpeza ${jobId}: ${(erro as Error).name}`);
  }
}
