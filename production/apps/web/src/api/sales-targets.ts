import { apiDelete, apiGet, apiPost } from "./client.js";

export interface SalesTargetDto {
  id: string;
  userId: string | null;
  userName: string | null;
  teamId: string | null;
  teamName: string | null;
  periodStart: string;
  periodEnd: string;
  amount: string;
  currency: string;
  createdByUserId: string | null;
  createdAt: string;
}

export interface CreateSalesTargetInput {
  userId?: string;
  teamId?: string;
  periodStart: string;
  periodEnd: string;
  amount: number;
  currency?: string;
}

/**
 * Cliente real de `sales_targets` (doc 12 §3 Fase 18, Grupo 2 "Metas e forecast") — cadastro
 * restrito a Administrador/Executivo Comercial pelo backend (`SalesTargetWriteGuard`); o
 * botão de cadastro fica visível a todos (mesmo princípio já documentado em `OrgAdminGuard`:
 * "usuário sem permissão recebe 403 real do backend, não só esconder botão no frontend"),
 * erro real exibido se o perfil não tiver permissão.
 */
export function listSalesTargets(): Promise<SalesTargetDto[]> {
  return apiGet("/sales-targets");
}

export function createSalesTarget(input: CreateSalesTargetInput): Promise<SalesTargetDto> {
  return apiPost("/sales-targets", input);
}

export function deleteSalesTarget(id: string): Promise<void> {
  return apiDelete(`/sales-targets/${id}`);
}
