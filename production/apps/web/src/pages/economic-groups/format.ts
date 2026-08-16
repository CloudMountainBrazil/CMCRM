import type { BadgeVariant } from "design-system";
import { formatEventDate } from "../../shared/datetime.js";

export const POTENTIAL_LABEL: Record<string, string> = {
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};
export const POTENTIAL_VARIANT: Record<string, BadgeVariant> = {
  alto: "success",
  medio: "warning",
  baixo: "inactive",
};

export { formatCurrencyBRL } from "../../shared/currency.js";

/**
 * Fase 2 (doc 18 §2 item 4, achado real): esta função formatava `lastReviewedAt`/
 * `lastActivityAt`/`occurredAt`/`createdAt` — todos `timestamptz` (migrations 0008/0011),
 * não coluna `date` pura — ancorando em UTC. Um evento perto da meia-noite em
 * América/São Paulo (UTC-3) trocava de dia na tela. Corrigido delegando a
 * `formatEventDate` (`shared/datetime.ts`), que ancora no fuso do negócio.
 */
export function formatDateBR(iso: string | null | undefined): string {
  return formatEventDate(iso);
}
