import { describe, expect, it } from "vitest";
import {
  confiancaDoNome,
  normalizarCnpj,
  raizDoCnpj,
  validarBuscaDeEmpresa,
  validarCriacaoDeEmpresa,
  validarCriacaoDeOportunidade,
  MINIMO_DE_CARACTERES_DA_BUSCA_POR_NOME,
} from "../../src/modules/presales-inbound/inbound-contract.js";

/**
 * F6 do doc 16 — o que só a unidade prova, no caminho secundário.
 *
 * A prova por execução real (`infra/temporal/scripts/cdc16-f6-prova.ts`) exercita os três caminhos
 * contra a porta viva, com a chave real do par. O que ela não faz barato é varrer a tabela de
 * recusas do contrato — cada linha aqui custaria uma requisição lá e não ficaria mais verdadeira.
 */
describe("F6 — a busca de empresa", () => {
  it("exige ao menos um critério", () => {
    const r = validarBuscaDeEmpresa({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro.details).toContain("informe tax_id, cnpj_root ou name");
  });

  it("recusa nome curto demais para ser busca", () => {
    // A regra existe contra varredura: uma letra devolveria meia carteira do CRM a quem só tem a
    // chave do par.
    const r = validarBuscaDeEmpresa({ name: "SA" });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.erro.details?.[0]).toContain(String(MINIMO_DE_CARACTERES_DA_BUSCA_POR_NOME));
  });

  it("aceita nome no limite", () => {
    expect(validarBuscaDeEmpresa({ name: "PET" }).ok).toBe(true);
  });

  it("recusa tax_id sem dígito nenhum", () => {
    const r = validarBuscaDeEmpresa({ tax_id: "sem numero" });
    expect(r.ok).toBe(false);
  });

  it("normaliza CNPJ formatado e cru para o mesmo número", () => {
    expect(normalizarCnpj("33.000.167/0001-01")).toBe("33000167000101");
    expect(normalizarCnpj("33000167000101")).toBe("33000167000101");
  });

  it("a raiz identifica a EMPRESA, e o CNPJ inteiro o estabelecimento", () => {
    // Matriz e filial: mesma raiz, CNPJs diferentes. É por isso que a raiz NÃO deduplica.
    expect(raizDoCnpj("33.000.167/0001-01")).toBe("33000167");
    expect(raizDoCnpj("33.000.167/0123-45")).toBe("33000167");
    expect(raizDoCnpj("1234567")).toBeUndefined();
  });
});

describe("F6 — o grau de confiança do nome nunca decide sozinho", () => {
  it("nunca chega a 1, nem no casamento exato", () => {
    // ADR 0001 §2.9: busca por nome sempre volta para confirmação humana. Um 1 convidaria o outro
    // lado a decidir sozinho quando o nome batesse.
    expect(confiancaDoNome("Petróleo Brasileiro S.A.", "PETROLEO BRASILEIRO SA")).toBeLessThan(1);
    expect(confiancaDoNome("Petróleo Brasileiro S.A.", "PETROLEO BRASILEIRO SA")).toBeGreaterThan(
      0.8,
    );
  });

  it("ordena o parecido acima do distante", () => {
    const exato = confiancaDoNome("Petrobras", "Petrobras");
    const prefixo = confiancaDoNome("Petrobras", "Petrobras Distribuidora");
    const contido = confiancaDoNome("Petrobras", "Grupo Petrobras Holding");
    const nada = confiancaDoNome("Petrobras", "Vale");
    expect(exato).toBeGreaterThan(prefixo);
    expect(prefixo).toBeGreaterThan(contido);
    expect(contido).toBeGreaterThan(nada);
  });

  it("ignora acento e pontuação, que é onde os dois cadastros divergem", () => {
    expect(confiancaDoNome("PETROLEO", "Petróleo")).toBeGreaterThan(0.8);
  });
});

describe("F6 — a criação de empresa", () => {
  it("exige nome", () => {
    const r = validarCriacaoDeEmpresa({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro.details).toContain("name é obrigatório");
  });

  it("aceita empresa sem CNPJ, que é o caso do edital que não o traz", () => {
    const r = validarCriacaoDeEmpresa({ name: "Prefeitura de Exemplo" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.tax_id).toBeUndefined();
      expect(r.valor.type).toBe("prospect");
    }
  });

  it("recusa CNPJ que não é CNPJ", () => {
    // Um `tax_id` de 3 dígitos entraria no cadastro, não casaria com nada e reapareceria como
    // empresa duplicada meses depois.
    const r = validarCriacaoDeEmpresa({ name: "X", tax_id: "123" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro.details).toContain("tax_id deve ser um CNPJ de 14 dígitos");
  });

  it("aceita CNPJ formatado", () => {
    const r = validarCriacaoDeEmpresa({ name: "X", tax_id: "33.000.167/0001-01" });
    expect(r.ok).toBe(true);
  });

  it("recusa tipo fora do conjunto que a tela sabe desenhar", () => {
    const r = validarCriacaoDeEmpresa({ name: "X", type: "inventado" });
    expect(r.ok).toBe(false);
  });

  it("guarda de onde o nome saiu", () => {
    const r = validarCriacaoDeEmpresa({
      name: "X",
      created_from: { presales_project_id: "proj-1", document_ref: "edital.pdf" },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.valor.created_from?.presales_project_id).toBe("proj-1");
  });
});

describe("F6 — a criação de oportunidade", () => {
  const base = { crm_company_id: "c1", name: "Edital 1/2026", presales_project_id: "p1" };

  it("exige os três campos que a spec declara obrigatórios", () => {
    const r = validarCriacaoDeOportunidade({});
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro.details).toContain("crm_company_id é obrigatório");
      expect(r.erro.details).toContain("name é obrigatório");
      expect(r.erro.details).toContain("presales_project_id é obrigatório");
    }
  });

  it("assume presales e BRL quando não vêm", () => {
    const r = validarCriacaoDeOportunidade(base);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.origin).toBe("presales");
      expect(r.valor.currency).toBe("BRL");
    }
  });

  it("recusa data de fechamento que `new Date()` aceitaria calada", () => {
    // Mesma régua de `valid_until` da F4: um 2026-13-40 atravessaria e viraria Invalid Date na
    // tela do vendedor, longe de quem o mandou.
    const r = validarCriacaoDeOportunidade({ ...base, expected_close_date: "2026-13-40" });
    expect(r.ok).toBe(false);
  });

  it("recusa instante onde o contrato pede data civil", () => {
    const r = validarCriacaoDeOportunidade({
      ...base,
      expected_close_date: "2026-09-01T00:00:00Z",
    });
    expect(r.ok).toBe(false);
  });

  it("recusa valor negativo", () => {
    const r = validarCriacaoDeOportunidade({ ...base, value: -1 });
    expect(r.ok).toBe(false);
  });

  it("aceita quem criou como referência externa, sem exigir conta no CRM (D34)", () => {
    const r = validarCriacaoDeOportunidade({
      ...base,
      created_by: { name: "Marina Alves", presales_user_id: "u-9" },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.created_by?.name).toBe("Marina Alves");
      expect(r.valor.created_by?.crm_user_id).toBeUndefined();
    }
  });

  it("exige nome em created_by quando ele vem", () => {
    const r = validarCriacaoDeOportunidade({ ...base, created_by: { presales_user_id: "u-9" } });
    expect(r.ok).toBe(false);
  });
});
