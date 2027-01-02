import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";

/** Catálogo de vertical/subvertical (0174): ler é de qualquer usuário; manter, do administrador. */
export interface SubverticalDto {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  /** Já foi usado alguma vez: não se exclui, só se desativa. */
  used: boolean;
}

export interface VerticalDto extends SubverticalDto {
  subverticals: SubverticalDto[];
}

export interface UnlinkedVerticalTextDto {
  text: string;
  count: number;
  matches: boolean;
}

export interface VerticalChanges {
  name?: string;
  isActive?: boolean;
  sortOrder?: number;
}

const caminho = (verticalId?: string, subverticalId?: string) =>
  "/verticals" +
  (verticalId ? `/${verticalId}` : "") +
  (subverticalId ? `/subverticals/${subverticalId}` : "");

export function listVerticals(): Promise<VerticalDto[]> {
  return apiGet("/verticals");
}

export function getVerticalUsage(): Promise<Record<string, number>> {
  return apiGet("/verticals/usage");
}

export function listUnlinkedVerticalTexts(): Promise<UnlinkedVerticalTextDto[]> {
  return apiGet("/verticals/unlinked");
}

export function linkVerticalText(text: string, verticalId: string): Promise<{ linked: number }> {
  return apiPost("/verticals/link", { text, verticalId });
}

/** Com `verticalId`, cria uma subvertical dela. */
export function createVertical(
  name: string,
  verticalId?: string,
  chave?: string,
): Promise<unknown> {
  return apiPost(verticalId ? `${caminho(verticalId)}/subverticals` : caminho(), { name }, chave);
}

export function updateVertical(
  changes: VerticalChanges,
  verticalId: string,
  subverticalId?: string,
): Promise<unknown> {
  return apiPatch(caminho(verticalId, subverticalId), changes);
}

export function removeVertical(verticalId: string, subverticalId?: string): Promise<void> {
  return apiDelete(caminho(verticalId, subverticalId));
}
