import "dotenv/config";
import { Connection, WorkflowClient } from "@temporalio/client";

/**
 * Doc 12 Fase 16 (10/08/2026) — limpeza real de higiene de teste: `integrations.spec.ts`
 * inicia um `googleWatchRenewalWorkflow` real por execução e nunca encerrava — cada rodada
 * do e2e deixava um workflow de "renovação para sempre" órfão rodando contra uma conexão de
 * teste que nunca teve credencial real. Achado real que motivou esta limpeza: dezenas desses
 * workflows acumulados de sessões anteriores, combinados com um bug real de backoff (corrigido
 * na mesma fase, `workflows.ts` `RETRY_AFTER_ERROR_MS`), sobrecarregaram o host
 * `cmcrm-dev-01` (load average de pico 69). Encerra o workflow real pelo id, melhor esforço
 * (nunca falha o teste que chama isto — a limpeza é higiene, não parte do critério real de
 * validação da renovação em si).
 */
async function main() {
  const [workflowId] = process.argv.slice(2);
  if (!workflowId) throw new Error("uso: terminate-workflow.ts <workflowId>");

  const connection = await Connection.connect({ address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233" });
  const client = new WorkflowClient({ connection, namespace: process.env.TEMPORAL_NAMESPACE ?? "default" });
  await client.getHandle(workflowId).terminate("limpeza real de e2e (doc 12 Fase 16) — workflow de teste, sem credencial real, nunca precisa continuar rodando");
  console.log(`[terminate-workflow] workflow '${workflowId}' encerrado`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
