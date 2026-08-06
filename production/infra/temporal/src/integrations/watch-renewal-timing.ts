/**
 * Duplicado deliberadamente de `apps/api/src/modules/integrations/shared/watch-renewal-
 * timing.ts` — `infra-temporal` não é consumido como dependência de workspace (não tem
 * build/main/types, só roda via `tsx` direto), mesmo padrão de duplicação já registrado para
 * o shape do input do WhatsApp (`temporal-client.service.ts`, Fase 5): 2 processos
 * independentemente deployáveis, mantenha em sincronia se a lógica mudar. Usada DENTRO do
 * workflow (`workflows.ts`) — lógica pura determinística, segura sob o sandbox do Temporal
 * (o `new Date()` default é interceptado pelo runtime do workflow e replay-safe).
 */
export const DEFAULT_RENEWAL_BUFFER_MS = 24 * 60 * 60 * 1000;

export function msUntilNextRenewal(expirationEpochMs: number, now: Date = new Date(), bufferMs: number = DEFAULT_RENEWAL_BUFFER_MS): number {
  const renewAt = expirationEpochMs - bufferMs;
  return Math.max(0, renewAt - now.getTime());
}
