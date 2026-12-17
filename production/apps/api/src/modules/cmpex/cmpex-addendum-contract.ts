import { createHash } from "node:crypto";

/**
 * CMPEX F7, K1-CRM-B (C11) — o contrato do receptor de aditivo: `cmpex-commercial-change.v1`
 * (R5 `02_ADITIVOS_E_OPORTUNIDADE_GANHA_CMCRM.md` §6.1) e a resposta `cmcrm-addendum-link.v1` (§6.2).
 *
 * Dois tipos de evento chegam do CMPEX:
 *  - `addendum.client_accepted`: o cliente aceitou formalmente o aditivo (L-04, R5 l.56);
 *  - `addendum.adjusted`: evento COMPENSATÓRIO (L6, R5 l.46/106). `signed_amount_delta` é o ajuste
 *    que se SOMA ao saldo do aditivo; nunca substitui nem apaga o fato anterior.
 *
 * O validador é manual (o repositório não tem JSON-Schema em runtime), no estilo de
 * `presales-inbound/inbound-contract.ts`. Campos desconhecidos são ignorados — mas entram no hash do
 * corpo, de modo que a idempotência compara tudo o que o outro lado mandou.
 */
export const CONTRATO_ADITIVO = "cmpex-commercial-change.v1";
export const CONTRATO_RESPOSTA_ADITIVO = "cmcrm-addendum-link.v1";

export const TIPOS_DE_EVENTO_DE_ADITIVO = [
  "addendum.client_accepted",
  "addendum.adjusted",
] as const;
export type TipoDeEventoDeAditivo = (typeof TIPOS_DE_EVENTO_DE_ADITIVO)[number];

export interface EventoDeAditivo {
  eventId: string;
  eventType: TipoDeEventoDeAditivo;
  occurredAt: Date;
  addendumRef: string;
  originOpportunityId: string;
  contractRef: string | null;
  revision: number;
  currency: string;
  /** Texto com 2 casas, com sinal. É o que vai ao banco (numeric(14,2)). */
  signedAmountDelta: string;
  evidenceSha256: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;
const MOEDA = /^[A-Z]{3}$/;
// R6: `^-?\d+\.\d{2,6}$`. O banco guarda 2 casas: mais casas só se forem zeros.
const DELTA = /^-?\d{1,12}\.\d{2,6}$/;
const DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export type ResultadoDaValidacao =
  { ok: true; evento: EventoDeAditivo } | { ok: false; erros: string[] };

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

export function validarEventoDeAditivo(corpo: unknown): ResultadoDaValidacao {
  const erros: string[] = [];
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) {
    return { ok: false, erros: ["o corpo deve ser um objeto JSON"] };
  }
  const c = corpo as Record<string, unknown>;
  if (c.contract_version !== CONTRATO_ADITIVO)
    erros.push(`contract_version deve ser ${CONTRATO_ADITIVO}`);

  const eventId = texto(c.event_id);
  if (!eventId || !UUID.test(eventId)) erros.push("event_id deve ser um uuid");

  const eventType = c.event_type;
  if (!TIPOS_DE_EVENTO_DE_ADITIVO.includes(eventType as TipoDeEventoDeAditivo)) {
    erros.push(`event_type deve ser um de: ${TIPOS_DE_EVENTO_DE_ADITIVO.join(", ")}`);
  }

  const occurredAtTexto = texto(c.occurred_at);
  const occurredAt =
    occurredAtTexto && DATA_HORA.test(occurredAtTexto) ? new Date(occurredAtTexto) : null;
  if (!occurredAt || Number.isNaN(occurredAt.getTime()))
    erros.push("occurred_at deve ser data-hora ISO 8601 com fuso");

  if (!texto(c.tenant_ref)) erros.push("tenant_ref é obrigatório");
  const addendumRef = texto(c.addendum_ref);
  if (!addendumRef) erros.push("addendum_ref é obrigatório");
  else if (addendumRef.length > 200) erros.push("addendum_ref excede 200 caracteres");

  const origem = texto(c.origin_crm_opportunity_ref);
  if (!origem || !UUID.test(origem))
    erros.push("origin_crm_opportunity_ref deve ser o id da oportunidade de origem (uuid)");

  const contractRef =
    c.contract_ref === undefined || c.contract_ref === null ? null : texto(c.contract_ref);
  if (c.contract_ref !== undefined && c.contract_ref !== null && !contractRef)
    erros.push("contract_ref, quando presente, não pode ser vazio");

  const revision = c.revision;
  if (
    typeof revision !== "number" ||
    !Number.isInteger(revision) ||
    revision < 1 ||
    revision > 1_000_000
  ) {
    erros.push("revision deve ser um inteiro >= 1");
  }

  const currency = texto(c.currency);
  if (!currency || !MOEDA.test(currency)) erros.push("currency deve ter 3 letras maiúsculas");

  const delta = texto(c.signed_amount_delta);
  let signedAmountDelta = "";
  if (!delta || !DELTA.test(delta)) {
    erros.push(
      'signed_amount_delta deve ser texto decimal com sinal e 2 a 6 casas (ex.: "25000.00")',
    );
  } else {
    const [inteiro, fracao = ""] = delta.split(".");
    if (/[^0]/.test(fracao.slice(2))) {
      erros.push("signed_amount_delta tem precisão acima de 2 casas: o CMCRM guarda centavos");
    }
    signedAmountDelta = `${inteiro}.${fracao.slice(0, 2)}`;
  }

  const evidencia = c.customer_acceptance_evidence_sha256;
  if (eventType === "addendum.client_accepted") {
    if (typeof evidencia !== "string" || !SHA256.test(evidencia)) {
      erros.push("customer_acceptance_evidence_sha256 deve ter 64 caracteres hexadecimais");
    }
  } else if (
    evidencia !== undefined &&
    evidencia !== null &&
    (typeof evidencia !== "string" || !SHA256.test(evidencia))
  ) {
    erros.push(
      "customer_acceptance_evidence_sha256, quando presente, deve ter 64 caracteres hexadecimais",
    );
  }

  if (erros.length > 0) return { ok: false, erros };
  return {
    ok: true,
    evento: {
      eventId: eventId!.toLowerCase(),
      eventType: eventType as TipoDeEventoDeAditivo,
      occurredAt: occurredAt!,
      addendumRef: addendumRef!,
      originOpportunityId: origem!.toLowerCase(),
      contractRef,
      revision: revision as number,
      currency: currency!,
      signedAmountDelta,
      evidenceSha256: typeof evidencia === "string" ? evidencia.toLowerCase() : null,
    },
  };
}

/** sha256 do corpo como o outro lado o mandou (a mesma serialização repetida na retentativa). */
export function hashDoCorpoDeAditivo(corpo: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(corpo ?? null))
    .digest("hex");
}
