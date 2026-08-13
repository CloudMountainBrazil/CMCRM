import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

/**
 * Cliente de `sales_targets` — **generalizado na Fase 5 do doc 14** (escopo 4, D22): a meta
 * deixou de ser exclusivamente monetária (`amount`) e passou a ter métrica, unidade, direção,
 * cascata e origem.
 *
 * ⚠ `source: "pessoal"` é a meta que o próprio usuário define para si: o backend força o alvo
 * para o usuário autenticado e só mostra a meta para ele — por isso o formulário pessoal não
 * oferece escolha de vendedor.
 */
export interface SalesTargetDto {
  id: string;
  userId: string | null;
  userName: string | null;
  teamId: string | null;
  teamName: string | null;
  periodStart: string;
  periodEnd: string;
  /** `numeric` do Postgres volta como string — converta antes de formatar. */
  targetValue: string;
  metricKey: string;
  unit: string;
  direction: "maior_melhor" | "menor_melhor";
  source: "lider" | "pessoal";
  parentTargetId: string | null;
  label: string | null;
  currency: string;
  createdByUserId: string | null;
  createdAt: string;
}

export interface CreateSalesTargetInput {
  userId?: string;
  teamId?: string;
  metricKey?: string;
  periodStart: string;
  periodEnd: string;
  targetValue: number;
  parentTargetId?: string;
  source?: "lider" | "pessoal";
  label?: string;
  currency?: string;
}

export interface UpdateSalesTargetInput {
  targetValue?: number;
  periodStart?: string;
  periodEnd?: string;
  parentTargetId?: string | null;
  label?: string;
}

export function listSalesTargets(): Promise<SalesTargetDto[]> {
  return apiGet("/sales-targets");
}

export function createSalesTarget(input: CreateSalesTargetInput): Promise<SalesTargetDto> {
  return apiPost("/sales-targets", input);
}

export function updateSalesTarget(
  id: string,
  input: UpdateSalesTargetInput,
): Promise<SalesTargetDto> {
  return apiPatch(`/sales-targets/${id}`, input);
}

export function deleteSalesTarget(id: string): Promise<void> {
  return apiDelete(`/sales-targets/${id}`);
}
