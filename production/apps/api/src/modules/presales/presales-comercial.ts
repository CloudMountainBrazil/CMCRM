/**
 * R2-01: os sete campos comerciais, como vão no envio, para a prévia. `null` = não informado, que
 * não é o mesmo que zero nem que lista vazia. A margem é a digitada no formulário.
 */
export interface PreviaComercial {
  value: number | null;
  currency: string;
  probability: number | null;
  expectedCloseDate: string | null;
  risks: string[];
  stage: string | null;
  origin: string | null;
}

export function previaComercial(o: {
  value: unknown;
  currency: string | null;
  probability: number | null;
  expectedCloseDate: unknown;
  risks: unknown;
  stageName: string | null;
  origin: string | null;
}): PreviaComercial {
  return {
    value: o.value == null ? null : Number(o.value),
    currency: o.currency ?? "BRL",
    probability: o.probability ?? null,
    expectedCloseDate: o.expectedCloseDate
      ? new Date(o.expectedCloseDate as string).toISOString().slice(0, 10)
      : null,
    risks: Array.isArray(o.risks) ? (o.risks as string[]) : [],
    stage: o.stageName ?? null,
    origin: o.origin || null,
  };
}
