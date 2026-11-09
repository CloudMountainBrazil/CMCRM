import { describe, expect, it } from "vitest";
import {
  analyzeEconomicLink,
  classifyPartner,
  cnpjRoot,
  companyNameFrom,
  isAlertRegistrationStatus,
  matrizCnpjFromRoot,
  type ExistingCompanySummary,
} from "../../src/modules/cnpj-enrichment/economic-link.js";
import type { CnpjPartner } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.types.js";

/**
 * Fase 4 do doc 19 — as regras de grupo econômico, provadas contra o dado REAL da Receita
 * Federal. Cada fixture abaixo foi copiada de uma resposta de verdade da BrasilAPI,
 * consultada durante a fase e registrada no §5.4 do doc 19; nenhuma foi inventada para o
 * teste passar. A parte que consulta a rede vive na spec e2e — aqui fica só a decisão, que
 * é onde os achados A03/A04 mostraram que é fácil errar.
 */

/** Sócio real da Seara Alimentos: pessoa jurídica NACIONAL, com raiz de 8 dígitos (A03). */
const SOCIO_SEARA_HOLDING = {
  document: "46294688",
  qualification: "Sócio",
  country: null,
  countryCode: null,
  partnerIdentifier: 1,
};

/** Sócio real da Seara Holding: pessoa jurídica NO EXTERIOR, com o MESMO formato (A04). */
const SOCIO_JBS_LUXEMBOURG = {
  document: "38036569",
  qualification: "Sócio Pessoa Jurídica Domiciliado no Exterior",
  country: "LUXEMBURGO",
  countryCode: 445,
  partnerIdentifier: 1,
};

/** Sócio real da Petrobras: pessoa física, documento mascarado pela própria Receita. */
const SOCIO_PESSOA_FISICA = {
  document: "***912137**",
  qualification: "Diretor",
  country: null,
  countryCode: null,
  partnerIdentifier: 2,
};

function partner(input: typeof SOCIO_SEARA_HOLDING, name: string): CnpjPartner {
  return {
    name,
    document: input.document,
    qualification: input.qualification,
    country: input.country,
    kind: classifyPartner(input),
  };
}

function company(overrides: Partial<ExistingCompanySummary> = {}): ExistingCompanySummary {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    name: "Empresa já cadastrada",
    taxId: null,
    cnpjRoot: null,
    economicGroupId: null,
    partnerDocuments: [],
    ...overrides,
  };
}

describe("classificação de sócio (achados A03/A04)", () => {
  it("reconhece sócio pessoa jurídica nacional pela raiz de 8 dígitos", () => {
    expect(classifyPartner(SOCIO_SEARA_HOLDING)).toBe("pessoa-juridica-nacional");
  });

  it("reconhece sócio no exterior mesmo tendo EXATAMENTE o mesmo formato de 8 dígitos", () => {
    // O núcleo do A04: pelo tamanho os dois são indistinguíveis.
    expect(SOCIO_JBS_LUXEMBOURG.document).toHaveLength(SOCIO_SEARA_HOLDING.document.length);
    expect(classifyPartner(SOCIO_JBS_LUXEMBOURG)).toBe("pessoa-juridica-exterior");
  });

  it("classifica pelo exterior mesmo sem país, só pela qualificação", () => {
    expect(classifyPartner({ ...SOCIO_JBS_LUXEMBOURG, country: null, countryCode: null })).toBe(
      "pessoa-juridica-exterior",
    );
  });

  it("classifica pelo exterior mesmo sem qualificação, só pelo país", () => {
    expect(classifyPartner({ ...SOCIO_JBS_LUXEMBOURG, qualification: null })).toBe(
      "pessoa-juridica-exterior",
    );
  });

  it("reconhece pessoa física pelo documento mascarado", () => {
    expect(classifyPartner(SOCIO_PESSOA_FISICA)).toBe("pessoa-fisica");
    // Sem o identificador da Receita, o asterisco ainda resolve.
    expect(classifyPartner({ ...SOCIO_PESSOA_FISICA, partnerIdentifier: null })).toBe(
      "pessoa-fisica",
    );
  });
});

describe("montagem do CNPJ da holding a partir da raiz (A03)", () => {
  it("monta a matriz real da Seara Holding a partir de 46294688", () => {
    // Valor real: `46294688000160` é SEARA HOLDING LTDA na Receita Federal.
    expect(matrizCnpjFromRoot("46294688")).toBe("46294688000160");
  });

  it("recusa raiz que não tem 8 dígitos, em vez de chutar", () => {
    expect(matrizCnpjFromRoot("4629468")).toBeNull();
    expect(matrizCnpjFromRoot("462946880001")).toBeNull();
  });

  it("extrai a raiz de um CNPJ formatado como o produto grava", () => {
    expect(cnpjRoot("02.914.460/0001-50")).toBe("02914460");
  });
});

describe("regra 1 — raiz igual são filiais da MESMA empresa, nunca grupo", () => {
  it("decide por mesma empresa mesmo quando há sócio PJ nacional no quadro", () => {
    /**
     * Este é o caso que a ordem das regras existe para proteger: uma filial da Seara tem a
     * Seara Holding no QSA exatamente como a matriz tem. Decidir pela holding primeiro
     * criaria um grupo econômico para juntar dois estabelecimentos da mesma empresa.
     */
    const analysis = analyzeEconomicLink({
      cnpj: "02914460000231",
      partners: [partner(SOCIO_SEARA_HOLDING, "SEARA HOLDING LTDA")],
      existingCompanies: [
        company({ name: "Seara Alimentos", taxId: "02.914.460/0001-50", cnpjRoot: "02914460" }),
      ],
    });
    expect(analysis.verdict).toBe("mesma-empresa");
    expect(analysis.holding).toBeNull();
    expect(analysis.sameRootCompanies).toHaveLength(1);
    expect(analysis.explanation).toContain("mesma empresa");
  });

  it("CMCRM-023 (QA F2, 08/11/2026): CNPJ exatamente igual a uma empresa já cadastrada é 'mesma-empresa', não 'sem-vinculo'", () => {
    // Até a correção, o filtro excluía quem tivesse o CNPJ EXATAMENTE igual — pensado para não
    // "confundir a empresa consigo mesma", mas esta função só roda em PREVIEW de criação
    // (`analyzeCnpj`), antes de a empresa existir: não há "self" para excluir, e o duplicado
    // exato (o caso mais grave) saía sem veredito nenhum.
    const analysis = analyzeEconomicLink({
      cnpj: "02914460000150",
      partners: [],
      existingCompanies: [
        company({ name: "Seara Alimentos", taxId: "02.914.460/0001-50", cnpjRoot: "02914460" }),
      ],
    });
    expect(analysis.verdict).toBe("mesma-empresa");
    expect(analysis.explanation).toContain("Mesmo CNPJ");
    expect(analysis.sameRootCompanies).toHaveLength(1);
  });

  it("CMCRM-023: CNPJ já cadastrado com sócio pessoa física em comum continua 'mesma-empresa', nunca 'sugestão de sócio em comum'", () => {
    // Reproduz o achado real: a empresa duplicada tinha sócio pessoa física em comum (natural —
    // é a MESMA empresa, os mesmos sócios), e sem a regra 1 segurando o caso primeiro, a decisão
    // caía na regra 4 e rotulava "mesmo CNPJ" como se fosse apenas uma sugestão de vínculo.
    const analysis = analyzeEconomicLink({
      cnpj: "02914460000150",
      partners: [partner(SOCIO_PESSOA_FISICA, "Sócio em Comum")],
      existingCompanies: [
        company({
          name: "Seara Alimentos",
          taxId: "02.914.460/0001-50",
          cnpjRoot: "02914460",
          partnerDocuments: [SOCIO_PESSOA_FISICA.document],
        }),
      ],
    });
    expect(analysis.verdict).toBe("mesma-empresa");
    expect(analysis.verdict).not.toBe("sugestao-por-pessoa-fisica");
    expect(analysis.explanation).toContain("Mesmo CNPJ");
  });
});

describe("regra 2 — sócio PJ nacional cria o grupo com a holding como cabeça", () => {
  it("aponta a Seara Holding como cabeça do grupo da Seara Alimentos", () => {
    const analysis = analyzeEconomicLink({
      cnpj: "02914460000150",
      partners: [
        partner(SOCIO_PESSOA_FISICA, "GILBERTO TOMAZONI"),
        partner(SOCIO_SEARA_HOLDING, "SEARA HOLDING LTDA"),
      ],
      existingCompanies: [],
    });
    expect(analysis.verdict).toBe("grupo-por-holding");
    expect(analysis.holding).toEqual({
      partnerName: "SEARA HOLDING LTDA",
      partnerRoot: "46294688",
      cnpjMatriz: "46294688000160",
    });
  });

  it("ignora sócio cuja raiz é a da própria empresa (holding no próprio quadro)", () => {
    const analysis = analyzeEconomicLink({
      cnpj: "46294688000160",
      partners: [partner({ ...SOCIO_SEARA_HOLDING, document: "46294688" }, "SEARA HOLDING LTDA")],
      existingCompanies: [],
    });
    expect(analysis.verdict).not.toBe("grupo-por-holding");
  });
});

describe("regra 3 — sócio no exterior NÃO cria grupo", () => {
  it("recusa criar grupo para a Seara Holding, cuja sócia é a JBS de Luxemburgo", () => {
    const analysis = analyzeEconomicLink({
      cnpj: "46294688000160",
      partners: [
        partner(SOCIO_PESSOA_FISICA, "GUILHERME PERBOYRE CAVALCANTI"),
        partner(SOCIO_JBS_LUXEMBOURG, "JBS GLOBAL LUXEMBOURG S.A R.L."),
      ],
      existingCompanies: [],
    });
    expect(analysis.verdict).toBe("sem-grupo-socio-exterior");
    expect(analysis.holding).toBeNull();
    expect(analysis.foreignPartners).toEqual([
      { name: "JBS GLOBAL LUXEMBOURG S.A R.L.", country: "LUXEMBURGO" },
    ]);
  });
});

describe("regra 4 — sócio pessoa física em comum é SUGESTÃO, não fato", () => {
  it("sugere o vínculo, sem criar grupo nenhum", () => {
    const analysis = analyzeEconomicLink({
      cnpj: "33000167000101",
      partners: [partner(SOCIO_PESSOA_FISICA, "ANGELICA GARCIA COBAS LAUREANO")],
      existingCompanies: [
        company({ name: "Outra Empresa do Sócio", partnerDocuments: ["***912137**"] }),
      ],
    });
    expect(analysis.verdict).toBe("sugestao-por-pessoa-fisica");
    expect(analysis.holding).toBeNull();
    expect(analysis.personSuggestions[0]?.companies[0]?.name).toBe("Outra Empresa do Sócio");
    expect(analysis.explanation).toContain("sugestão");
  });

  it("não sugere nada quando nenhuma empresa cadastrada compartilha o sócio", () => {
    const analysis = analyzeEconomicLink({
      cnpj: "33000167000101",
      partners: [partner(SOCIO_PESSOA_FISICA, "ANGELICA GARCIA COBAS LAUREANO")],
      existingCompanies: [company({ partnerDocuments: ["***000000**"] })],
    });
    expect(analysis.verdict).toBe("sem-vinculo");
  });
});

describe("nome e situação com que a empresa nasce (entregável 4)", () => {
  it("usa a razão social como nome e o fantasia como apelido — o caso Petrobras", () => {
    expect(
      companyNameFrom({
        legalName: "PETROLEO BRASILEIRO S A PETROBRAS",
        tradeName: "PETROBRAS - EDISE",
      }),
    ).toEqual({ name: "PETROLEO BRASILEIRO S A PETROBRAS", tradeName: "PETROBRAS - EDISE" });
  });

  it("trata fantasia vazio como ausência, não como apelido em branco", () => {
    // A Receita devolve string vazia (não `null`) para quem não tem fantasia — Seara é assim.
    expect(companyNameFrom({ legalName: "SEARA ALIMENTOS LTDA", tradeName: "" })).toEqual({
      name: "SEARA ALIMENTOS LTDA",
      tradeName: null,
    });
  });

  it("sinaliza BAIXADA e INAPTA, e não sinaliza ATIVA", () => {
    expect(isAlertRegistrationStatus("BAIXADA")).toBe(true);
    expect(isAlertRegistrationStatus("INAPTA")).toBe(true);
    expect(isAlertRegistrationStatus("SUSPENSA")).toBe(true);
    expect(isAlertRegistrationStatus("ATIVA")).toBe(false);
    expect(isAlertRegistrationStatus(null)).toBe(false);
  });
});
