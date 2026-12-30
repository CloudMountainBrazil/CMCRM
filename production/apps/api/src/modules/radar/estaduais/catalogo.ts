import type { FonteId } from "../fonte.js";

export const FONTES_ESTADUAIS = ["pe", "pb", "rs", "ba", "rj", "es"] as const;

/** Nome na tela, a atribuição e a licença que os termos de cada fonte declaram (FONTES-NATIVAS). */
export const NOMES: Record<FonteId, { nome: string; atribuicao: string; licenca: string }> = {
  pncp: {
    nome: "PNCP",
    atribuicao: "Fonte: Portal Nacional de Contratações Públicas (PNCP).",
    licenca: "Licença não informada.",
  },
  pe: {
    nome: "Tribunal de Contas de Pernambuco (TCE-PE)",
    atribuicao: "Fonte: TCE-PE, dados abertos.",
    licenca: "Uso livre declarado pelo TCE-PE para controle social; uso comercial não citado.",
  },
  pb: {
    nome: "Dados abertos da Paraíba",
    atribuicao: "Fonte: Governo da Paraíba, dados.pb.gov.br, licença CC BY 4.0.",
    licenca: "CC BY 4.0",
  },
  rs: {
    nome: "LicitaCon (TCE-RS)",
    atribuicao: "Fonte: TCE-RS. Informações cadastradas pelo órgão e não analisadas pelo Tribunal.",
    licenca: "Sem licença nomeada; a página traz o selo Open Definition.",
  },
  ba: {
    nome: "Dados abertos da Bahia",
    atribuicao: "Fonte: dados.ba.gov.br (SEFAZ-BA).",
    licenca: "Reprodução autorizada com citação da fonte.",
  },
  rj: {
    nome: "SIGA (Governo do Rio de Janeiro)",
    atribuicao: "Fonte: compras.rj.gov.br.",
    licenca: "Licença não informada.",
  },
  es: {
    nome: "Dados abertos do Espírito Santo",
    atribuicao: "Fonte: Governo do Espírito Santo, dados.es.gov.br, licença CC BY.",
    licenca: "CC BY",
  },
};
