import { describe, expect, it } from "vitest";
import {
  decisionLevelRank,
  fieldsFromBrasilApi,
  fieldsFromEconodata,
  isIrregularRegistration,
  normalizeEconodataPerson,
} from "../../src/modules/enrichment/enrichment-fields.js";
import type { EconodataCompany } from "../../src/modules/enrichment/econodata.client.js";

/**
 * Fase 4 do doc 14 — normalização das duas fontes para um vocabulário único.
 *
 * O corpo de resposta usado aqui é **real**: recortado da chamada de validação feita em
 * 12/08/2026 contra `POST /v4/companies/search` para o CNPJ 47.960.950/0001-21 (Magazine Luiza),
 * com os buckets `cadastro`, `estrategico`, `contatosBasicos` e `contatosAvancados`. Isso importa
 * porque o cliente anterior foi escrito contra um contrato imaginado e nunca funcionou — um teste
 * com fixture inventada teria passado do mesmo jeito.
 */

/** Recorte fiel da resposta real (valores preservados, listas cortadas para caber). */
const REAL_RESPONSE: EconodataCompany = {
  cnpj: "47.960.950/0001-21",
  cadastro: {
    razaoSocial: "MAGAZINE LUIZA S/A",
    nomeFantasia: "MAGAZINE LUIZA",
    tipoUnidade: "MATRIZ",
    situacao: "ATIVA",
    uf: "SP",
    cidade: "FRANCA",
    setores: ["Comércio Varejista"],
    cnaePrimario: { codigo: "G-4713-0/04", descricao: "Lojas de departamentos ou magazines" },
    cnaesSecundarios: [{ cnae: "C-3329-5/01", descricao: "Serviços de montagem de móveis" }],
    endereco: {
      logradouro: "RUA VOLUNTARIOS DA FRANCA",
      bairro: "CENTRO",
      cidade: "FRANCA",
      uf: "SP",
      cep: "14.400-490",
    },
    naturezaJuridica: { codigo: "204-6", nome: "Sociedade Anônima Aberta" },
    situacaoCadastral: { tipo: "ATIVA", data: "2005-11-03T00:00:00Z", motivo: null },
    regimeTributario: { anterior: null, atual: "LUCRO REAL" },
    situacaoSimples: { situacao: "NAO OPTANTE", mei: false },
    enquadramentoPorte: "Sem Enquadramento",
    dataAbertura: "1966-10-24T00:00:00Z",
    capitalSocial: 14202162484,
    socios: [
      {
        nome: "ANDRE LUIZ DE SOUZA FATALA",
        qualificacao: "Diretor",
        cpf: "***.571.038-**",
        dataEntrada: "2019-09-11T00:00:00",
      },
    ],
    nivelAtividade: "alta",
  },
  estrategico: {
    headcountCnpj: { de: 30, ate: 49, valor: 40, origem: "Linkedin" },
    faturamentoCnpj: { de: 30000001, ate: 50000000, valor: 40000001, origem: "Rankings setoriais" },
    tecnologias: { categorias: ["Automação de Marketing"], tecnologias: ["Mautic"] },
  },
  contatosBasicos: {
    telefones: [
      {
        numero: "16988224215",
        tipo: "celular",
        temWhatsapp: false,
        assertividade: "media",
        verificado: false,
      },
    ],
    emailReceita: "fiscal.estadual@magazineluiza.com.br",
    emailsValidadosSetores: ["adauto.araujo@magazineluiza.com.br"],
  },
  contatosAvancados: {
    decisores: {
      total: 4103,
      temMais: true,
      itens: [
        {
          nome: "LUIZ BARSI",
          cargos: ["MAIOR INVESTIDOR PESSOA FISICA"],
          tipo: "Decisor",
          nivelDecisao: "C-LEVEL",
          classificacaoMacro: ["Financeiro"],
          classificacaoMicro: ["Investimento"],
          emails: null,
          urlFoto: null,
          redesSociais: [],
          dataDado: "2025-06-12T00:00:00Z",
        },
      ],
    },
    websites: [{ dominio: "magalu.com", assertividade: "alta", valido: true, temMx: true }],
    redesSociais: [{ rede: "Facebook", dominio: "facebook.com/magazineluiza", posicao: 1 }],
  },
};

function byKey(fields: ReturnType<typeof fieldsFromEconodata>, key: string) {
  return fields.find((field) => field.fieldKey === key);
}

describe("enrichment-fields — normalização da Econodata (contrato real)", () => {
  const fields = fieldsFromEconodata(REAL_RESPONSE);

  it("lê os decisores no caminho REAL do contrato, não em body.decisores[]", () => {
    // Este é o erro fatal #4 do §2 Fase 4: o cliente antigo lia `body.decisores[]`, que não
    // existe. O caminho real é `empresa.contatosAvancados.decisores.itens[]`.
    const person = normalizeEconodataPerson(REAL_RESPONSE.contatosAvancados!.decisores!.itens![0]!);
    expect(person).not.toBeNull();
    expect(person!.name).toBe("LUIZ BARSI");
  });

  it("trata cargos e emails como ARRAY, e não inventa telefone no decisor", () => {
    const raw = REAL_RESPONSE.contatosAvancados!.decisores!.itens![0]!;
    const person = normalizeEconodataPerson(raw)!;
    // `cargos[]`, não `cargo`.
    expect(person.title).toBe("MAIOR INVESTIDOR PESSOA FISICA");
    // `emails` é array OU null — aqui null, que é o caso da maioria dos decisores reais.
    expect(person.emails).toEqual([]);
    // O contrato NÃO tem `telefone` no decisor; o normalizador não expõe campo nenhum de
    // telefone, então não há como o orquestrador gravar `[undefined]` como o antigo fazia.
    expect("phone" in person).toBe(false);
    expect(person.decisionLevel).toBe("C-LEVEL");
    // `classificacaoMacro[0]` vira o departamento.
    expect(person.department).toBe("Financeiro");
    // `dataDado` — quando a FONTE observou, não quando consultamos.
    expect(person.observedAt).toBe("2025-06-12T00:00:00Z");
  });

  it("preserva a origem POR CAMPO que a Econodata devolve", () => {
    // É o que o escopo 2 pede explicitamente: usar o `origem` de cada dado.
    expect(byKey(fields, "headcount")?.sourceDetail).toBe("Linkedin");
    expect(byKey(fields, "annualRevenue")?.sourceDetail).toBe("Rankings setoriais");
  });

  it("guarda faixa junto do valor, para a tela não fingir precisão que a fonte não tem", () => {
    expect(byKey(fields, "headcount")?.value).toEqual({ value: 40, min: 30, max: 49 });
    expect(byKey(fields, "annualRevenue")?.value).toEqual({
      value: 40000001,
      min: 30000001,
      max: 50000000,
      currency: "BRL",
    });
  });

  it('deriva confiança baixa de origem "Presumido"', () => {
    const presumed = fieldsFromEconodata({
      estrategico: { headcountCnpj: { de: 10, ate: 50, valor: 30, origem: "Presumido" } },
    });
    expect(byKey(presumed, "headcount")?.confidence).toBe("baixa");
    // Valor pontual com origem identificada = confiança alta.
    expect(byKey(fields, "headcount")?.confidence).toBe("alta");
  });

  it("normaliza o endereço para o mesmo shape que a BrasilAPI grava", () => {
    // Duas fontes escrevendo `companies.address` precisam do mesmo formato, senão a tela teria
    // que saber quem escreveu para saber como ler.
    expect(byKey(fields, "address")?.value).toEqual({
      street: "RUA VOLUNTARIOS DA FRANCA",
      number: null,
      complement: null,
      neighborhood: "CENTRO",
      city: "FRANCA",
      state: "SP",
      zipCode: "14.400-490",
    });
  });

  it("guarda o total de decisores da fonte, não só os que couberam no preview", () => {
    // Honestidade sobre o que não veio: 1 item devolvido, 4.103 existem.
    expect(byKey(fields, "decisionMakerCount")?.value).toBe(4103);
  });

  it("mantém o CPF do sócio mascarado como a fonte entregou", () => {
    const partners = byKey(fields, "partners")?.value as { taxIdMasked: string }[];
    expect(partners[0]!.taxIdMasked).toBe("***.571.038-**");
  });

  it("não gera campo para bucket ausente", () => {
    // `perfilNegocio` não foi pedido nesta resposta — nenhum campo dele pode aparecer.
    expect(byKey(fields, "businessSize")).toBeUndefined();
    expect(byKey(fields, "governmentReceipts")).toBeUndefined();
  });
});

describe("enrichment-fields — BrasilAPI", () => {
  it("marca a Receita Federal como origem e confiança alta", () => {
    const fields = fieldsFromBrasilApi({
      cnpj: "47960950000121",
      legalName: "MAGAZINE LUIZA S/A",
      tradeName: null,
      cnaeCode: "4713004",
      cnaeDescription: "Lojas de departamentos",
      cnaeSecondary: [],
      registrationStatus: "Ativa",
      legalNature: "Sociedade Anônima Aberta",
      companySize: "DEMAIS",
      address: null,
      source: "brasilapi",
    });
    const legalName = fields.find((field) => field.fieldKey === "legalName");
    expect(legalName?.source).toBe("brasilapi");
    expect(legalName?.confidence).toBe("alta");
    // Campo nulo não vira linha — nulo não é dado.
    expect(fields.find((field) => field.fieldKey === "tradeName")).toBeUndefined();
    expect(fields.find((field) => field.fieldKey === "address")).toBeUndefined();
  });
});

describe("situação cadastral irregular = risco comercial", () => {
  it("reconhece as duas grafias que as fontes usam", () => {
    // BrasilAPI devolve "Baixada"; Econodata devolve "BAIXADA".
    expect(isIrregularRegistration("Baixada")).toBe(true);
    expect(isIrregularRegistration("BAIXADA")).toBe(true);
    expect(isIrregularRegistration("Inapta")).toBe(true);
    expect(isIrregularRegistration("SUSPENSA")).toBe(true);
    expect(isIrregularRegistration("ATIVA")).toBe(false);
    expect(isIrregularRegistration("Ativa")).toBe(false);
    expect(isIrregularRegistration(null)).toBe(false);
  });
});

describe("níveis de decisão — insumo da sugestão de hierarquia", () => {
  it("ordena do topo para a base, tolerando acento", () => {
    expect(decisionLevelRank("C-LEVEL")).toBe(0);
    expect(decisionLevelRank("DIREÇÃO")).toBe(1);
    expect(decisionLevelRank("GERÊNCIA")).toBe(2);
    expect(decisionLevelRank("COORDENAÇÃO E SUPERVISÃO")).toBe(3);
    expect(decisionLevelRank("OPERACIONAIS")).toBe(4);
    expect(decisionLevelRank("cargo inventado")).toBeNull();
    expect(decisionLevelRank(null)).toBeNull();
  });

  it("um nível mais alto tem rank MENOR — a sugestão sobe, não desce", () => {
    expect(decisionLevelRank("C-LEVEL")!).toBeLessThan(decisionLevelRank("GERÊNCIA")!);
  });
});
