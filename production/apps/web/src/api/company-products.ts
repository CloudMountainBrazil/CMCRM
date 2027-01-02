import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export interface CompanyProductDto {
  id: string;
  companyId: string;
  /** Nulo quando o produto foi removido do catálogo depois do vínculo — a linha continua existindo. */
  productId: string | null;
  productCode: string | null;
  productName: string | null;
  productStatus: string | null;
  /** Vêm como string do backend (tipo `numeric` do Postgres) — converta antes de formatar. */
  quantity: string;
  estimatedPrice: string;
  notes: string | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCompanyProductPayload {
  productId: string;
  quantity?: number;
  estimatedPrice?: number;
  notes?: string;
}

export type UpdateCompanyProductPayload = Partial<Omit<CreateCompanyProductPayload, "productId">>;

/**
 * Vínculo produto↔empresa real (F3 do programa CMCRM, módulo `company-products`) — puro
 * registro/histórico de relacionamento; nunca promove a Proposta diretamente (proposta sempre
 * nasce de uma oportunidade — ver `opportunity-products.ts`).
 */
export function listCompanyProducts(companyId: string): Promise<CompanyProductDto[]> {
  return apiGet(`/company-products?companyId=${encodeURIComponent(companyId)}`);
}

export function createCompanyProduct(
  companyId: string,
  payload: CreateCompanyProductPayload,
  chave?: string,
): Promise<CompanyProductDto> {
  return apiPost(`/company-products?companyId=${encodeURIComponent(companyId)}`, payload, chave);
}

export function updateCompanyProduct(
  companyId: string,
  id: string,
  payload: UpdateCompanyProductPayload,
): Promise<CompanyProductDto> {
  return apiPatch(`/company-products/${id}?companyId=${encodeURIComponent(companyId)}`, payload);
}

export function removeCompanyProduct(companyId: string, id: string): Promise<{ removed: true }> {
  return apiDelete(`/company-products/${id}?companyId=${encodeURIComponent(companyId)}`);
}
