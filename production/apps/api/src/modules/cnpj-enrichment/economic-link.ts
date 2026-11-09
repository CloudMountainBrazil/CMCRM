import { formatCnpj, isValidCnpj, normalizeCnpj } from "./cnpj.util.js";
import type { CnpjPartner } from "./cnpj-enrichment.types.js";

/**
 * Fase 4 do doc 19 — as regras de **vínculo econômico a partir do dado público**, isoladas
 * como funções puras (sem banco, sem rede) porque são a parte da fase que precisa ser provada
 * caso a caso e que os achados A03/A04 do inventário mostraram ser fácil de errar.
 *
 * O que o quadro de sócios (QSA) da Receita Federal realmente publica, medido contra a
 * BrasilAPI antes de escrever qualquer linha:
 *
 * - Sócio **pessoa física**: documento mascarado, no formato `***981437**` — nunca o CPF
 *   inteiro. Serve para comparar duas empresas entre si, nunca para identificar a pessoa.
 * - Sócio **pessoa jurídica nacional**: a **raiz de 8 dígitos**, não o CNPJ (A03). A Seara
 *   Alimentos aponta para `46294688`; o CNPJ da holding (`46294688000160`) precisa ser
 *   montado — raiz + `0001` + os dois dígitos verificadores calculados.
 * - Sócio **pessoa jurídica no exterior**: **exatamente o mesmo formato de 8 dígitos** (A04).
 *   `38036569` (JBS Global Luxembourg) é indistinguível de uma raiz nacional pelo tamanho.
 *   O que separa os dois é a qualificação ("Sócio Pessoa Jurídica Domiciliado no Exterior")
 *   e o país — e é por isso que este módulo classifica pelos dois, nunca pelo tamanho.
 */

/** Ordem da matriz em todo CNPJ brasileiro: raiz + `0001` + dígito verificador. */
const ORDEM_DA_MATRIZ = "0001";

const PESOS_PRIMEIRO_DIGITO = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_SEGUNDO_DIGITO = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function digitoVerificador(digitos: string, pesos: number[]): number {
  const soma = digitos
    .split("")
    .reduce((acc, digito, indice) => acc + Number(digito) * pesos[indice]!, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** Raiz de 8 dígitos de um CNPJ completo — o que identifica a EMPRESA, não o estabelecimento. */
export function cnpjRoot(rawCnpj: string): string | null {
  const digitos = normalizeCnpj(rawCnpj);
  return digitos.length >= 8 ? digitos.slice(0, 8) : null;
}

/**
 * Monta o CNPJ da **matriz** a partir de uma raiz de 8 dígitos (A03). Devolve `null` quando a
 * raiz não tem 8 dígitos — nunca chuta, porque um CNPJ montado errado vira uma consulta que
 * falha sempre e parece problema do provedor.
 */
export function matrizCnpjFromRoot(root: string): string | null {
  const digitos = normalizeCnpj(root);
  if (digitos.length !== 8) return null;
  const base = `${digitos}${ORDEM_DA_MATRIZ}`;
  const primeiro = digitoVerificador(base, PESOS_PRIMEIRO_DIGITO);
  const segundo = digitoVerificador(`${base}${primeiro}`, PESOS_SEGUNDO_DIGITO);
  const completo = `${base}${primeiro}${segundo}`;
  return isValidCnpj(completo) ? completo : null;
}

/**
 * Classificação real de um sócio do QSA. **Nunca pelo tamanho do documento** (A04): país
 * preenchido ou qualificação de exterior mandam, e só depois entra o identificador da Receita
 * (`1` = pessoa jurídica, `2` = pessoa física, `3` = estrangeiro).
 */
export function classifyPartner(input: {
  document: string | null;
  qualification: string | null;
  country: string | null;
  countryCode: number | null;
  partnerIdentifier: number | null;
}): CnpjPartner["kind"] {
  const qualificacao = (input.qualification ?? "").toLowerCase();
  const noExterior =
    qualificacao.includes("exterior") ||
    qualificacao.includes("estrangeir") ||
    (input.country !== null && input.country.trim().length > 0) ||
    (input.countryCode !== null && input.countryCode > 0);
  if (noExterior) return "pessoa-juridica-exterior";

  if (input.partnerIdentifier === 3) return "pessoa-juridica-exterior";
  if (input.partnerIdentifier === 1) return "pessoa-juridica-nacional";
  if (input.partnerIdentifier === 2) return "pessoa-fisica";

  /**
   * Sem identificador (provedor que não devolve o campo): o documento decide. Pessoa física
   * vem mascarada (`***981437**`, com asteriscos); raiz de pessoa jurídica vem com 8 dígitos
   * limpos. Este é o ÚLTIMO critério, nunca o primeiro.
   */
  const documento = input.document ?? "";
  if (documento.includes("*")) return "pessoa-fisica";
  return normalizeCnpj(documento).length === 8 ? "pessoa-juridica-nacional" : "pessoa-fisica";
}

/** Situações cadastrais que fazem a empresa entrar no CRM **sinalizada** (entregável 4). */
const SITUACOES_DE_ALERTA = new Set(["BAIXADA", "INAPTA", "SUSPENSA", "NULA"]);

export function isAlertRegistrationStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return SITUACOES_DE_ALERTA.has(status.trim().toUpperCase());
}

/**
 * Nome com que a empresa nasce (entregável 4). A **razão social** é o nome; o nome fantasia
 * vira apelido e nunca o substitui — pelo fantasia, a matriz da Petrobras se chamaria
 * "PETROBRAS - EDISE" (verificado na Receita: é o nome do edifício-sede, não o da empresa).
 */
export function companyNameFrom(enrichment: {
  legalName: string | null;
  tradeName: string | null;
}): { name: string | null; tradeName: string | null } {
  const razao = enrichment.legalName?.trim() ?? "";
  const fantasia = enrichment.tradeName?.trim() ?? "";
  return {
    name: razao.length > 0 ? razao : null,
    tradeName: fantasia.length > 0 ? fantasia : null,
  };
}

/** Empresa já cadastrada no tenant, na forma mínima que as regras precisam comparar. */
export interface ExistingCompanySummary {
  id: string;
  name: string;
  taxId: string | null;
  cnpjRoot: string | null;
  economicGroupId: string | null;
  partnerDocuments: string[];
}

export type EconomicLinkVerdict =
  /** Mesma raiz: são estabelecimentos da MESMA empresa. Grupo econômico não entra nisso. */
  | "mesma-empresa"
  /** Sócio pessoa jurídica nacional: há holding, e ela é a cabeça do grupo. */
  | "grupo-por-holding"
  /** Só sócio no exterior: o dado público não prova grupo nenhum aqui. */
  | "sem-grupo-socio-exterior"
  /** Sócio pessoa física em comum com empresa já cadastrada: sugestão, jamais fato. */
  | "sugestao-por-pessoa-fisica"
  /** Nada no dado público liga esta empresa a outra. */
  | "sem-vinculo";

export interface EconomicLinkAnalysis {
  verdict: EconomicLinkVerdict;
  /** Frase pronta para a tela — a mesma que vai ao registro da fase. */
  explanation: string;
  /** Preenchido em `mesma-empresa`: os estabelecimentos já cadastrados com a mesma raiz. */
  sameRootCompanies: ExistingCompanySummary[];
  /** Preenchido em `grupo-por-holding`: quem é a cabeça, e por qual sócio ela foi encontrada. */
  holding: {
    partnerName: string;
    partnerRoot: string;
    /** CNPJ da matriz da holding, MONTADO a partir da raiz (A03) — sempre validado. */
    cnpjMatriz: string;
  } | null;
  /** Preenchido em `sugestao-por-pessoa-fisica`: precisa de confirmação humana, nunca grava sozinho. */
  personSuggestions: {
    partnerName: string;
    partnerDocument: string;
    companies: ExistingCompanySummary[];
  }[];
  /** Sócios no exterior encontrados — aparecem na tela mesmo quando não geram grupo (A04). */
  foreignPartners: { name: string; country: string | null }[];
}

/**
 * A decisão inteira, a partir do enriquecimento real e das empresas já cadastradas no tenant.
 *
 * Ordem deliberada, e ela importa: **raiz igual vence tudo**. Uma filial da Seara tem a Seara
 * Holding no quadro de sócios exatamente como a matriz tem — decidir pela holding primeiro
 * criaria um grupo econômico para juntar dois estabelecimentos da mesma empresa, que é
 * precisamente o que o entregável 3 proíbe.
 */
type Entrada = {
  cnpj: string;
  partners: CnpjPartner[];
  existingCompanies: ExistingCompanySummary[];
};

/** Regra 1 — mesma raiz: são estabelecimentos da MESMA empresa (entregável 3). */
function regraMesmaEmpresa(
  input: Entrada,
  base: EconomicLinkAnalysis,
): EconomicLinkAnalysis | null {
  const raiz = cnpjRoot(input.cnpj);
  if (!raiz) return null;
  const proprioCnpj = normalizeCnpj(input.cnpj);
  /**
   * CMCRM-023 (QA F2, 08/11/2026): a versão anterior excluía daqui quem tivesse o CNPJ
   * EXATAMENTE igual (`!== proprioCnpj`) — pensada para não "confundir a empresa consigo
   * mesma", mas `analyzeEconomicLink` só é chamado por `analyzeCnpj` (`CompaniesService`),
   * ANTES de a empresa existir (preview de criação, `CreateCompanyDialog`): não há "self"
   * nenhum para excluir aqui. Excluir o próprio CNPJ excluía exatamente o caso mais grave — o
   * duplicado exato — que caía, sem raiz nem holding pra segurar, na regra 4 (pessoa física em
   * comum), rotulando "mesmo CNPJ" como "sugestão de sócio pessoa física em comum".
   */
  const mesmaRaiz = input.existingCompanies.filter((company) => company.cnpjRoot === raiz);
  if (mesmaRaiz.length === 0) return null;
  const cnpjExatamenteIgual = mesmaRaiz.some(
    (company) => normalizeCnpj(company.taxId ?? "") === proprioCnpj,
  );
  const nomes = mesmaRaiz.map((company) => company.name).join(", ");
  return {
    ...base,
    verdict: "mesma-empresa",
    explanation: cnpjExatamenteIgual
      ? `Mesmo CNPJ (${formatCnpj(proprioCnpj)}) de ${nomes}: empresa já cadastrada, não uma nova.`
      : `Mesma raiz de CNPJ (${raiz}) de ${nomes}: são estabelecimentos da mesma empresa, não um grupo econômico.`,
    sameRootCompanies: mesmaRaiz,
  };
}

/** Regra 2 — sócio pessoa jurídica NACIONAL: a holding é a cabeça do grupo (achado A03). */
function regraHolding(input: Entrada, base: EconomicLinkAnalysis): EconomicLinkAnalysis | null {
  const raiz = cnpjRoot(input.cnpj);
  for (const partner of input.partners) {
    if (partner.kind !== "pessoa-juridica-nacional") continue;
    const partnerRoot = normalizeCnpj(partner.document ?? "");
    /**
     * Uma empresa pode ter a própria raiz no QSA (a holding figura no quadro do próprio
     * estabelecimento). Isso não é um grupo — é ela mesma.
     */
    if (partnerRoot.length !== 8 || partnerRoot === raiz) continue;
    const cnpjMatriz = matrizCnpjFromRoot(partnerRoot);
    if (!cnpjMatriz) continue;
    return {
      ...base,
      verdict: "grupo-por-holding",
      explanation: `${partner.name} é sócia pessoa jurídica nacional (raiz ${partnerRoot}): o grupo econômico nasce com ela como cabeça.`,
      holding: { partnerName: partner.name, partnerRoot, cnpjMatriz },
    };
  }
  return null;
}

/** Regra 3 — só sócio no exterior: o dado público não prova grupo nenhum (achado A04). */
function regraSocioNoExterior(base: EconomicLinkAnalysis): EconomicLinkAnalysis | null {
  if (base.foreignPartners.length === 0) return null;
  const nomes = base.foreignPartners
    .map((partner) => (partner.country ? `${partner.name} (${partner.country})` : partner.name))
    .join(", ");
  return {
    ...base,
    verdict: "sem-grupo-socio-exterior",
    explanation: `Sócio pessoa jurídica no exterior (${nomes}): a Receita publica só a raiz, que não corresponde a um CNPJ brasileiro. Nenhum grupo econômico é criado.`,
  };
}

/** Regra 4 — pessoa física em comum: SUGESTÃO, a confirmar por gente (entregável 3). */
function regraPessoaFisicaEmComum(
  input: Entrada,
  base: EconomicLinkAnalysis,
): EconomicLinkAnalysis | null {
  const suggestions: EconomicLinkAnalysis["personSuggestions"] = [];
  for (const partner of input.partners) {
    if (partner.kind !== "pessoa-fisica") continue;
    const documento = (partner.document ?? "").trim();
    if (documento.length === 0) continue;
    const companies = input.existingCompanies.filter((company) =>
      company.partnerDocuments.includes(documento),
    );
    if (companies.length > 0) {
      suggestions.push({ partnerName: partner.name, partnerDocument: documento, companies });
    }
  }
  if (suggestions.length === 0) return null;
  const nomes = suggestions.map((suggestion) => suggestion.partnerName).join(", ");
  return {
    ...base,
    verdict: "sugestao-por-pessoa-fisica",
    explanation: `Sócio pessoa física em comum (${nomes}) com empresa já cadastrada. Sociedade entre pessoas não prova controle: fica como sugestão, para alguém confirmar.`,
    personSuggestions: suggestions,
  };
}

/**
 * A decisão inteira, a partir do enriquecimento real e das empresas já cadastradas no tenant.
 *
 * A ordem é deliberada, e ela importa: **raiz igual vence tudo**. Uma filial da Seara tem a
 * Seara Holding no quadro de sócios exatamente como a matriz tem — avaliar a holding primeiro
 * criaria um grupo econômico para juntar dois estabelecimentos da mesma empresa, que é
 * precisamente o que o entregável 3 proíbe.
 */
export function analyzeEconomicLink(input: Entrada): EconomicLinkAnalysis {
  const base: EconomicLinkAnalysis = {
    verdict: "sem-vinculo",
    explanation: "O dado público não liga esta empresa a nenhuma outra já cadastrada.",
    sameRootCompanies: [],
    holding: null,
    personSuggestions: [],
    foreignPartners: input.partners
      .filter((partner) => partner.kind === "pessoa-juridica-exterior")
      .map((partner) => ({ name: partner.name, country: partner.country })),
  };

  return (
    regraMesmaEmpresa(input, base) ??
    regraHolding(input, base) ??
    regraSocioNoExterior(base) ??
    regraPessoaFisicaEmComum(input, base) ??
    base
  );
}
