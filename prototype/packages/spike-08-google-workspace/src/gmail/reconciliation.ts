export type SyncStrategy = "incremental" | "full-resync";

/**
 * Doc 06 §22 "reconciliação (estado local vs. servidor após gap/erro)". Lógica pura — decide a
 * estratégia a partir do resultado de `listHistorySince` (`src/gmail/client.ts`), sem fazer
 * nenhuma chamada de rede aqui. O Gmail não documenta um número fixo de dias de retenção do
 * histórico — a única forma confiável de saber que o `historyId` local ficou velho demais é a
 * própria API responder 404 (`historyIdTooOld`), daí a necessidade de sempre ter o fallback de
 * full-resync pronto, não uma suposição de prazo fixo.
 */
export function decideSyncStrategy(input: { historyIdTooOld: boolean; consecutiveIncrementalFailures: number }): SyncStrategy {
  if (input.historyIdTooOld) return "full-resync";
  // Mesmo sem 404 explícito, falhas incrementais repetidas (erro de rede, token expirado sendo
  // renovado, etc.) são tratadas como sinal de gap — depois de N tentativas, prefere-se pagar o
  // custo de um resync completo a arriscar um buraco silencioso no histórico local.
  if (input.consecutiveIncrementalFailures >= 3) return "full-resync";
  return "incremental";
}

export interface ReconciliationDiff {
  toAdd: string[];
  toRemove: string[];
}

/**
 * Doc 06 §22 "reconciliação" — depois de um full-resync (`listAllMessageIds`), compara o snapshot
 * do servidor com o estado local conhecido e calcula o diff mínimo (mensagens novas a inserir,
 * mensagens que sumiram do servidor — deletadas ou movidas para fora da label rastreada — a
 * remover localmente). Não decide COMO aplicar o diff (isso é do backend real, fora do escopo
 * deste spike de validação) — só o cálculo, que é a parte que precisa estar certa para não
 * duplicar nem perder mensagem.
 */
export function reconcileMessageIds(localKnownIds: readonly string[], serverIds: readonly string[]): ReconciliationDiff {
  const localSet = new Set(localKnownIds);
  const serverSet = new Set(serverIds);
  return {
    toAdd: serverIds.filter((id) => !localSet.has(id)),
    toRemove: localKnownIds.filter((id) => !serverSet.has(id)),
  };
}
