import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export type ProductStatus = "ativo" | "inativo";

export interface ProductDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string;
  /** Vem como string do backend (tipo `numeric` do Postgres) — converta antes de formatar. */
  referencePrice: string;
  currency: string;
  status: ProductStatus;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductPayload {
  code: string;
  name: string;
  description?: string;
  category?: string;
  unit?: string;
  referencePrice: number;
  currency?: string;
  status?: ProductStatus;
  tags?: string[];
}

/** CRM-CNPJ — `null` apaga descrição/categoria (campos opcionais); omitido = não mexe. */
export type UpdateProductPayload = Partial<
  Omit<CreateProductPayload, "description" | "category">
> & {
  description?: string | null;
  category?: string | null;
};

/** Catálogo de produtos real (Fase 8, doc 10 §3, módulo `products`) — CRUD completo. */
export function listProducts(status?: string): Promise<ProductDto[]> {
  const search = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiGet(`/products${search}`);
}

export function createProduct(payload: CreateProductPayload, chave?: string): Promise<ProductDto> {
  return apiPost("/products", payload, chave);
}

export function updateProduct(id: string, payload: UpdateProductPayload): Promise<ProductDto> {
  return apiPatch(`/products/${id}`, payload);
}

export function deleteProduct(id: string): Promise<{ id: string }> {
  return apiDelete(`/products/${id}`);
}

/** U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060) — em quantas propostas este produto aparece; usado para avisar antes de confirmar a remoção. */
export function getProductUsage(id: string): Promise<{ proposalCount: number }> {
  return apiGet(`/products/${id}/usage`);
}
