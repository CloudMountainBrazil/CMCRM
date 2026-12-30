import type { FonteId } from "../fonte.js";

export const FONTES_ESTADUAIS = ["pe", "pb", "rs", "ba", "rj", "es"] as const;

/** Nome na tela e a atribuição que os termos de cada fonte pedem. */
export const NOMES: Record<Exclude<FonteId, "pncp">, { nome: string; atribuicao: string }> = {
  pe: {
    nome: "Tribunal de Contas de Pernambuco (TCE-PE)",
    atribuicao: "Fonte: TCE-PE, dados abertos.",
  },
  pb: {
    nome: "Dados abertos da Paraíba",
    atribuicao: "Fonte: Governo da Paraíba, dados.pb.gov.br, licença CC BY 4.0.",
  },
  rs: {
    nome: "LicitaCon (TCE-RS)",
    atribuicao: "Fonte: TCE-RS. Informações cadastradas pelo órgão e não analisadas pelo Tribunal.",
  },
  ba: { nome: "Dados abertos da Bahia", atribuicao: "Fonte: dados.ba.gov.br (SEFAZ-BA)." },
  rj: { nome: "SIGA (Governo do Rio de Janeiro)", atribuicao: "Fonte: compras.rj.gov.br." },
  es: {
    nome: "Dados abertos do Espírito Santo",
    atribuicao: "Fonte: Governo do Espírito Santo, dados.es.gov.br, licença CC BY.",
  },
};
