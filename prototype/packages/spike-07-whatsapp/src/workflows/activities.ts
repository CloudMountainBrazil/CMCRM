import "dotenv/config";
import { loadWhatsappConfig } from "../config.js";
import { sendTemplateMessage, type SendMessageResult, type SendTemplateInput } from "../graph/client.js";

/**
 * Doc 09 §3 "retry" + doc 09 §1 (backend-first): a chamada real à Cloud API acontece DENTRO de
 * uma Activity do Temporal — nunca na função de workflow (sandbox determinístico, sem I/O de
 * rede permitido), mesma disciplina do Spike 5 (ADR 0005 §3.6/§3.13). O retry em si não é
 * reimplementado aqui: é a política nativa do Temporal configurada em `workflows.ts`
 * (`proxyActivities` com `retry`), que reentrega automaticamente em caso de falha transitória —
 * reaproveitando o motor já validado no Spike 4 (ADR 0003), não um backoff manual escrito do
 * zero para este spike.
 */
export async function sendTemplateWithRetryActivity(input: SendTemplateInput): Promise<SendMessageResult> {
  const config = loadWhatsappConfig();
  return sendTemplateMessage(config, input);
}
