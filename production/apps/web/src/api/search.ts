import { apiGet } from "./client.js";

export type SearchResultType = "company" | "person" | "opportunity" | "lead";

export interface SearchResultDto {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle: string | null;
  route: string;
}

/**
 * Busca global do ⌘K (doc 14 Fase 7) — `GET /search`, mesmo recorte de visibilidade que cada
 * tela normal já aplica (ver `search.service.ts` no backend). String vazia/só espaço nunca é
 * enviada pelo `CommandMenu` (ele filtra localmente antes de debouncear), mas o backend também
 * devolve `[]` para query vazia — nunca finge resultado.
 */
export function searchGlobal(q: string): Promise<SearchResultDto[]> {
  return apiGet(`/search?q=${encodeURIComponent(q)}`);
}
