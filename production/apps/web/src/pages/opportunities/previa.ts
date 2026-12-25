import type { OpportunityListItemDto } from "../../api/opportunities.js";

/**
 * O que o cartão já sabe, entregue à tela 360 para ela não abrir vazia. Vale só enquanto a
 * carga real não chega; fica em memória, nesta aba.
 */
const previas = new Map<string, OpportunityListItemDto>();

export function guardarPrevia(oportunidade: OpportunityListItemDto): void {
  previas.set(oportunidade.id, oportunidade);
}

export function lerPrevia(id: string | undefined): OpportunityListItemDto | undefined {
  return id ? previas.get(id) : undefined;
}

export function esquecerPrevias(): void {
  previas.clear();
}
