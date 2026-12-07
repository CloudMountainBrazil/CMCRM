import { opportunityOriginLabel } from "../../api/opportunities.js";
import type { WinRateBucketDto } from "../../api/analytics.js";

/** Chave que o servidor dá ao balde "Não informado" — o rótulo dele já vem em português. */
const SEM_DADO = "__sem_dado__";

/**
 * "Taxa de vitória por origem": o rótulo é o do cadastro de origem das oportunidades
 * (`opportunityOriginLabel`), nunca o slug cru (`formulario`, `indicacao`). Vale mesmo que o
 * servidor devolva o slug como rótulo.
 */
export function comRotuloDeOrigem(buckets: WinRateBucketDto[]): WinRateBucketDto[] {
  return buckets.map((b) =>
    b.key === SEM_DADO ? b : { ...b, label: opportunityOriginLabel(b.key) },
  );
}
