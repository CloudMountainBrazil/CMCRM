import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

export interface LossReasonTermDto {
  id: string;
  label: string;
  isActive: boolean;
}

/** Os ativos: o que a janela de perda oferece. */
export function listLossReasons(): Promise<LossReasonTermDto[]> {
  return apiGet("/pipelines/loss-reasons");
}

export function listAllLossReasons(): Promise<LossReasonTermDto[]> {
  return apiGet("/pipelines/loss-reasons/all");
}

export function createLossReason(label: string, chave?: string): Promise<LossReasonTermDto> {
  return apiPost("/pipelines/loss-reasons", { label }, chave);
}

export function updateLossReason(
  id: string,
  payload: { label?: string; active?: boolean },
): Promise<LossReasonTermDto> {
  return apiPatch(`/pipelines/loss-reasons/${id}`, payload);
}

export function deleteLossReason(id: string): Promise<void> {
  return apiDelete(`/pipelines/loss-reasons/${id}`);
}
