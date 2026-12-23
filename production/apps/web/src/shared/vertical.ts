/** Regras de exibição da vertical, iguais em tabela, cartão, ficha e filtro. */

/** Valor de filtro para "Sem vertical" / "Sem subvertical" (o mesmo que a API entende). */
export const SEM_VERTICAL = "sem";

/** Mesma regra de `chaveDoNome` do banco: sem acento, minúsculo, aparado, um espaço só. */
export function chaveDoNome(nome: string): string {
  return nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

/** Desativada continua aparecendo, marcada. */
export function nomeNoCatalogo(nome: string, ativo: boolean | null | undefined): string {
  return ativo === false ? `${nome} (desativada)` : nome;
}

export interface OportunidadeComVertical {
  verticalName?: string | null;
  verticalActive?: boolean | null;
  subverticalName?: string | null;
  subverticalActive?: boolean | null;
}

/** "Saúde · Hospitais privados", ou `null` quando a oportunidade está sem vertical. */
export function resumoDaVertical(o: OportunidadeComVertical): string | null {
  if (!o.verticalName) return null;
  const vertical = nomeNoCatalogo(o.verticalName, o.verticalActive);
  return o.subverticalName
    ? `${vertical} · ${nomeNoCatalogo(o.subverticalName, o.subverticalActive)}`
    : vertical;
}
