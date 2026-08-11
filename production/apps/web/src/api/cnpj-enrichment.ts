import { getActiveUser } from "../auth/oidc.js";
import { ApiError } from "./client.js";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string;

export interface CnaeSecondaryEntryDto {
  code: string;
  description: string;
}

export interface EnrichedAddressDto {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
}

export interface CnpjEnrichmentDto {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  cnaeCode: string | null;
  cnaeDescription: string | null;
  cnaeSecondary: CnaeSecondaryEntryDto[];
  registrationStatus: string | null;
  legalNature: string | null;
  companySize: string | null;
  address: EnrichedAddressDto | null;
  source: "brasilapi";
}

export interface CnpjExtractionDto {
  cnpj: string;
  enrichment: CnpjEnrichmentDto;
}

/**
 * doc 12 Fase 15 — `cnpj-enrichment` é deliberadamente PÚBLICO no backend (precisa funcionar
 * no wizard de Setup, antes de qualquer sessão existir), então usa `fetch` direto aqui (nunca
 * `request()`/`apiUpload()` de `client.ts`, que sempre tentam anexar um token — inofensivo
 * quando não há usuário logado, mas o endpoint nunca exige, mesmo padrão de
 * `apiPublicPost`/`apiPublicGet`).
 */
async function publicRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : (body.message ?? `${init.method ?? "GET"} ${path} -> ${response.status}`);
    throw new ApiError(response.status, message);
  }
  return response.json() as Promise<T>;
}

export function lookupCnpj(cnpj: string): Promise<CnpjEnrichmentDto> {
  return publicRequest("/cnpj-enrichment/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cnpj }),
  });
}

export async function extractCnpjFromDocument(file: File): Promise<CnpjExtractionDto> {
  // `getActiveUser()` só para não quebrar o fluxo autenticado (Empresas do CRM) — o wizard
  // de Setup (sem sessão) segue funcionando normalmente sem token.
  const user = await getActiveUser();
  const headers = new Headers();
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  return publicRequest("/cnpj-enrichment/extract", { method: "POST", headers, body: form });
}
