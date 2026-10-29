import type { CnpjEnrichmentResult } from "../cnpj-enrichment/cnpj-enrichment.types.js";
import type { EconodataCompany, EconodataFaixa, EconodataPessoa } from "./econodata.client.js";

/**
 * Vocabulário **único** de campos enriquecidos e a normalização das duas fontes para ele.
 *
 * Antes desta fase, BrasilAPI e Econodata eram dois mundos: a primeira escrevia direto em
 * colunas de `companies`, a segunda em `people`, e nada sabia da outra. O escopo 2 pede um
 * orquestrador só, com proveniência POR CAMPO. Este arquivo é a peça que torna isso possível:
 * cada fonte produz uma lista de `EnrichedField` no MESMO vocabulário, e o serviço decide o que
 * grava sem precisar saber de onde veio.
 *
 * Duas coisas que este arquivo deliberadamente NÃO faz: falar com o banco, e falar com a rede.
 * É função pura — por isso é testável sem infraestrutura, que é o que os testes unitários desta
 * fase exercitam.
 */

export type EnrichmentSource = "brasilapi" | "econodata";
export type EnrichmentConfidence = "alta" | "media" | "baixa";

export interface EnrichedField {
  /** Chave estável no vocabulário do CRM — nunca o path da fonte. */
  fieldKey: string;
  value: unknown;
  source: EnrichmentSource;
  /**
   * De onde DENTRO da fonte o dado veio. A Econodata devolve isso por dado (`origem`:
   * "Linkedin" para headcount, "Rankings setoriais" para faturamento, "Presumido" para
   * estimativa) e o escopo 2 pede explicitamente para usar. `null` quando a fonte não informa.
   */
  sourceDetail: string | null;
  confidence: EnrichmentConfidence | null;
  /** Quando a FONTE observou o dado (`dataDado`) — não quando nós consultamos. */
  observedAt: string | null;
}

/**
 * Campos que também têm coluna escalar em `companies`. A coluna existe para a LISTA poder
 * filtrar/ordenar com índice (escopo 4); `company_enrichment_fields` continua sendo a fonte da
 * proveniência. Só entram aqui os campos que a lista realmente usa — replicar o contrato
 * inteiro em colunas criaria duas cópias que divergem.
 */
export const FIELD_TO_COMPANY_COLUMN = {
  legalName: "legal_name",
  cnaeCode: "cnae_code",
  cnaeDescription: "cnae_description",
  registrationStatus: "registration_status",
  legalNature: "legal_nature",
  companySize: "company_size",
  headcount: "headcount",
  headcountMin: "headcount_min",
  headcountMax: "headcount_max",
  annualRevenue: "annual_revenue",
  annualRevenueMin: "annual_revenue_min",
  annualRevenueMax: "annual_revenue_max",
  businessSize: "business_size",
} as const satisfies Record<string, string>;

export type ProjectedFieldKey = keyof typeof FIELD_TO_COMPANY_COLUMN;

/** Colunas jsonb de `companies` que já existiam (migration 0022) e continuam sendo escritas. */
export const FIELD_TO_COMPANY_JSON_COLUMN = {
  address: "address",
  cnaeSecondary: "cnae_secondary",
} as const satisfies Record<string, string>;

/**
 * Rótulo em português de cada campo, para a ficha não ter que repetir esse mapa no frontend e
 * para os dois lados nunca divergirem sobre o nome de um campo.
 */
export const FIELD_LABELS: Record<string, string> = {
  legalName: "Razão social",
  tradeName: "Nome fantasia",
  cnaeCode: "CNAE principal",
  cnaeDescription: "Atividade principal",
  cnaeSecondary: "Atividades secundárias",
  registrationStatus: "Situação cadastral",
  registrationStatusReason: "Motivo da situação",
  registrationStatusDate: "Data da situação",
  legalNature: "Natureza jurídica",
  companySize: "Porte (Receita Federal)",
  businessSize: "Porte (perfil de negócio)",
  address: "Endereço",
  headcount: "Funcionários",
  annualRevenue: "Faturamento anual",
  groupHeadcount: "Funcionários (matriz + filiais)",
  groupAnnualRevenue: "Faturamento (matriz + filiais)",
  technologies: "Tecnologias em uso",
  websites: "Sites",
  socialProfiles: "Redes sociais",
  partners: "Quadro societário",
  phones: "Telefones",
  publicEmails: "E-mails públicos",
  sectorEmails: "E-mails por setor",
  registryEmail: "E-mail na Receita",
  openedOn: "Data de abertura",
  shareCapital: "Capital social",
  taxRegime: "Regime tributário",
  simplesStatus: "Simples Nacional",
  meiStatus: "MEI",
  branchType: "Matriz ou filial",
  legalNatureCode: "Código da natureza jurídica",
  companySizeCode: "Código do porte",
  municipalityIbgeCode: "Código IBGE do município",
  sectors: "Setores",
  activityLevel: "Nível de atividade",
  unitType: "Tipo de unidade",
  governmentReceipts: "Recebimentos de governo",
  foreignTrade: "Comércio exterior",
  sectorGrowth: "Crescimento do setor",
  decisionMakerCount: "Decisores mapeados na fonte",
};

/**
 * Situações cadastrais que representam **risco comercial** (escopo 4: "situação cadastral
 * irregular é risco comercial — destaque visual"). Vender para CNPJ baixado/inapto/suspenso é
 * problema de faturamento e de compliance, não detalhe cadastral.
 *
 * A comparação é feita sem acento e em maiúsculas porque as duas fontes escrevem diferente: a
 * BrasilAPI devolve "Ativa"/"Baixada" (capitalizado, do campo `descricao_situacao_cadastral`) e
 * a Econodata devolve "ATIVA"/"BAIXADA".
 */
const IRREGULAR_REGISTRATION_STATUSES = new Set(["BAIXADA", "INAPTA", "SUSPENSA", "NULA"]);

export function normalizeRegistrationStatus(status: string | null | undefined): string | null {
  if (!status) return null;
  return status
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

export function isIrregularRegistration(status: string | null | undefined): boolean {
  const normalized = normalizeRegistrationStatus(status);
  return normalized !== null && IRREGULAR_REGISTRATION_STATUSES.has(normalized);
}

// --- BrasilAPI ---------------------------------------------------------------------------------

/**
 * A BrasilAPI é um espelho do dado público da Receita Federal: sem `origem` por campo e sem
 * data de observação, mas de altíssima confiança para o que ela cobre (é o registro oficial).
 * Por isso todos os campos saem com `confidence: "alta"` e `sourceDetail` fixo — mentir uma
 * granularidade que a fonte não dá seria pior que admitir que ela não existe.
 */
export function fieldsFromBrasilApi(result: CnpjEnrichmentResult): EnrichedField[] {
  const base = {
    source: "brasilapi" as const,
    // TAREFA X2 (Fase 2) — o provider REAL que respondeu esta chamada ao data-proxy do CMSaaS
    // (`opencnpj` | `minhareceita` | `brasilapi`, o que o proxy informar), não mais o texto
    // fixo "Receita Federal": a Receita Federal é o DADO (as três fontes publicam o mesmo
    // cadastro público), o provider é QUEM entregou agora.
    sourceDetail: result.provider,
    confidence: "alta" as const,
    // TAREFA X2 — antes sempre `null` (a BrasilAPI direta nunca informava quando observou o
    // dado). Agora é o `fetched_at` real do data-proxy, inclusive numa resposta `stale` do
    // cache dele — uma data antiga aqui JÁ é o rótulo de "isto não é de agora" que
    // `CompanyEnrichmentCard.tsx` sabe renderizar, sem precisar de um estado novo na tela.
    observedAt: result.observedAt,
  };
  const fields: EnrichedField[] = [];
  const push = (fieldKey: string, value: unknown) => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value) && value.length === 0) return;
    fields.push({ fieldKey, value, ...base });
  };

  push("legalName", result.legalName);
  push("tradeName", result.tradeName);
  push("cnaeCode", result.cnaeCode);
  push("cnaeDescription", result.cnaeDescription);
  push("cnaeSecondary", result.cnaeSecondary);
  push("registrationStatus", result.registrationStatus);
  push("registrationStatusReason", result.registrationStatusReason);
  push("registrationStatusDate", result.registrationStatusDate);
  push("legalNature", result.legalNature);
  push("legalNatureCode", result.legalNatureCode);
  push("companySize", result.companySize);
  push("companySizeCode", result.companySizeCode);
  push("address", result.address);
  push("municipalityIbgeCode", result.municipalityIbgeCode);
  push("branchType", result.branchType);
  push("shareCapital", result.shareCapital);
  push("openedOn", result.openedOn);
  push("phones", result.phones);
  push("registryEmail", result.email);
  push("simplesStatus", result.simplesStatus);
  push("meiStatus", result.meiStatus);
  push(
    "taxRegime",
    result.taxRegimeHistory.map((entry) =>
      entry.taxationMethod ? `${entry.year}: ${entry.taxationMethod}` : String(entry.year),
    ),
  );
  /**
   * O ACHADO REAL desta fase (23/09/2026, ordem do dono): a BrasilAPI sempre devolveu `qsa`
   * completo (`brasilapi.client.ts::mapPartners`), a tela sempre soube renderizar "Quadro
   * societário" (`CompanyEnrichmentCard.tsx`), e esta era a ÚNICA das 27 chamadas de `push`
   * desta função que nunca existiu — `result.partners` chegava aqui preenchido e nada o
   * empurrava para `company_enrichment_fields`. `fieldsFromEconodata` sempre fez isto
   * corretamente (`push("partners", partners, ...)`); só o lado BrasilAPI ficava pela metade.
   */
  push("partners", result.partners);
  return fields;
}

// --- Econodata ---------------------------------------------------------------------------------

/**
 * Confiança derivada da `origem` que a Econodata devolve em cada faixa:
 *   - `"Presumido"` é a própria API dizendo que estimou → `baixa`;
 *   - faixa com valor pontual e origem identificada (ex. "Linkedin") → `alta`;
 *   - faixa sem valor pontual → `media` (o `valor` é o ponto médio, não uma medição).
 */
function confidenceForRange(range: EconodataFaixa): EnrichmentConfidence {
  const origin = (range.origem ?? "").trim().toLowerCase();
  if (origin === "presumido") return "baixa";
  if (range.valor !== null && range.valor !== undefined && origin.length > 0) return "alta";
  return "media";
}

interface RangeField {
  value: number | null;
  min: number | null;
  max: number | null;
  origin: string | null;
  confidence: EnrichmentConfidence;
}

/**
 * A Econodata guarda FAIXA a nível de CNPJ; `valor` é o ponto médio quando não há valor
 * pontual. Guardar os três (valor, de, até) é o que permite a tela ser honesta — mostrar
 * "R$ 30M a R$ 50M" em vez de "R$ 40.000.001", que dá uma falsa precisão de nove dígitos.
 */
function readRange(range: EconodataFaixa | null | undefined): RangeField | null {
  if (!range) return null;
  const value = range.valor ?? range.total ?? null;
  const min = range.de ?? null;
  const max = range.ate ?? null;
  if (value === null && min === null && max === null) return null;
  return {
    value,
    min,
    max,
    origin: range.origem ?? null,
    confidence: confidenceForRange(range),
  };
}

export function fieldsFromEconodata(company: EconodataCompany): EnrichedField[] {
  const fields: EnrichedField[] = [];
  const push = (
    fieldKey: string,
    value: unknown,
    options: {
      sourceDetail?: string | null;
      confidence?: EnrichmentConfidence | null;
      observedAt?: string | null;
    } = {},
  ) => {
    if (value === null || value === undefined) return;
    if (typeof value === "string" && value.trim() === "") return;
    if (Array.isArray(value) && value.length === 0) return;
    fields.push({
      fieldKey,
      value,
      source: "econodata",
      sourceDetail: options.sourceDetail ?? null,
      confidence: options.confidence ?? null,
      observedAt: options.observedAt ?? null,
    });
  };

  // --- cadastro ---------------------------------------------------------------------------
  const registry = company.cadastro;
  if (registry) {
    const registryOptions = { sourceDetail: "Receita Federal", confidence: "alta" as const };
    push("legalName", registry.razaoSocial, registryOptions);
    push("tradeName", registry.nomeFantasia, registryOptions);
    push("unitType", registry.tipoUnidade, registryOptions);
    push(
      "registrationStatus",
      registry.situacaoCadastral?.tipo ?? registry.situacao,
      registryOptions,
    );
    push("registrationStatusReason", registry.situacaoCadastral?.motivo, registryOptions);
    push("registrationStatusDate", registry.situacaoCadastral?.data, registryOptions);
    push("sectors", registry.setores, {
      sourceDetail: "Classificação Econodata",
      confidence: "media",
    });
    if (registry.cnaePrimario?.codigo) {
      push("cnaeCode", registry.cnaePrimario.codigo, registryOptions);
      push("cnaeDescription", registry.cnaePrimario.descricao, registryOptions);
    }
    const secondary = (registry.cnaesSecundarios ?? [])
      .filter((item) => item?.cnae)
      .map((item) => ({ code: String(item.cnae), description: item.descricao ?? "" }));
    push("cnaeSecondary", secondary, registryOptions);
    if (registry.endereco) {
      // Normalizado para o MESMO shape que a BrasilAPI grava em `companies.address`
      // (`EnrichedAddress`) — duas fontes escrevendo o mesmo campo precisam do mesmo formato,
      // senão a tela teria que saber quem escreveu para saber como ler.
      push(
        "address",
        {
          street: registry.endereco.logradouro ?? null,
          number: null,
          complement: null,
          neighborhood: registry.endereco.bairro ?? null,
          city: registry.endereco.cidade ?? null,
          state: registry.endereco.uf ?? null,
          zipCode: registry.endereco.cep ?? null,
        },
        registryOptions,
      );
    }
    push("legalNature", registry.naturezaJuridica?.nome, registryOptions);
    push("taxRegime", registry.regimeTributario?.atual, registryOptions);
    push("simplesStatus", registry.situacaoSimples?.situacao, registryOptions);
    push("companySize", registry.enquadramentoPorte, registryOptions);
    push("openedOn", registry.dataAbertura, registryOptions);
    push("shareCapital", registry.capitalSocial, registryOptions);
    push("activityLevel", registry.nivelAtividade, {
      sourceDetail: "Modelo Econodata",
      confidence: "media",
    });
    const partners = (registry.socios ?? [])
      .filter((item) => item?.nome)
      .map((item) => ({
        name: item.nome ?? "",
        role: item.qualificacao ?? null,
        // Já vem mascarado pela Econodata por LGPD; guardamos como veio, nunca completamos.
        taxIdMasked: item.cpf ?? null,
        entityTaxId: item.cnpjSocio ?? null,
        joinedOn: item.dataEntrada ?? null,
        legalRepresentative: item.representanteLegal ?? null,
      }));
    push("partners", partners, registryOptions);
  }

  // --- estrategico ------------------------------------------------------------------------
  const strategic = company.estrategico;
  if (strategic) {
    const headcount = readRange(strategic.headcountCnpj);
    if (headcount) {
      push(
        "headcount",
        { value: headcount.value, min: headcount.min, max: headcount.max },
        {
          sourceDetail: headcount.origin,
          confidence: headcount.confidence,
        },
      );
    }
    const revenue = readRange(strategic.faturamentoCnpj);
    if (revenue) {
      push(
        "annualRevenue",
        { value: revenue.value, min: revenue.min, max: revenue.max, currency: "BRL" },
        { sourceDetail: revenue.origin, confidence: revenue.confidence },
      );
    }
    const groupHeadcount = readRange(strategic.headcountMatrizFiliais);
    if (groupHeadcount) {
      push(
        "groupHeadcount",
        { value: groupHeadcount.value, min: groupHeadcount.min, max: groupHeadcount.max },
        { sourceDetail: groupHeadcount.origin, confidence: groupHeadcount.confidence },
      );
    }
    const groupRevenue = readRange(strategic.faturamentoMatrizFiliais);
    if (groupRevenue) {
      push(
        "groupAnnualRevenue",
        {
          value: groupRevenue.value,
          min: groupRevenue.min,
          max: groupRevenue.max,
          currency: "BRL",
        },
        { sourceDetail: groupRevenue.origin, confidence: groupRevenue.confidence },
      );
    }
    const tech = strategic.tecnologias;
    if (tech && (tech.tecnologias?.length || tech.categorias?.length)) {
      push(
        "technologies",
        { categories: tech.categorias ?? [], items: tech.tecnologias ?? [] },
        { sourceDetail: "Rastreio de tecnologias", confidence: "media" },
      );
    }
  }

  // --- perfilNegocio ----------------------------------------------------------------------
  // ⚠ Bucket NÃO exercitado ao vivo nesta fase (custa 10.900 tokens sozinho e o saldo da conta
  // de teste não cobria). Implementado contra o contrato publicado. Como o mapeamento é
  // defensivo (campo ausente = campo não gravado), um shape diferente do esperado resulta em
  // "nenhum dado" — nunca em dado errado.
  const profile = company.perfilNegocio;
  if (profile) {
    push("businessSize", profile.porte, { sourceDetail: "Perfil Econodata", confidence: "media" });
    push("governmentReceipts", profile.recebimentosGoverno, {
      sourceDetail: "Portal da Transparência",
      confidence: "media",
    });
    push("sectorGrowth", profile.situacaoCrescimentoSetor, {
      sourceDetail: "Perfil Econodata",
      confidence: "baixa",
    });
    const trade = profile.comercioExterior;
    if (trade && (trade.exportacaoAnos?.length || trade.importacaoAnos?.length)) {
      push(
        "foreignTrade",
        { exportYears: trade.exportacaoAnos ?? [], importYears: trade.importacaoAnos ?? [] },
        { sourceDetail: "Comex Stat", confidence: "media" },
      );
    }
  }

  // --- contatosBasicos --------------------------------------------------------------------
  const basicContacts = company.contatosBasicos;
  if (basicContacts) {
    const phones = (basicContacts.telefones ?? [])
      .filter((item) => item?.numero)
      .map((item) => ({
        number: item.numero ?? "",
        type: item.tipo ?? null,
        hasWhatsapp: item.temWhatsapp ?? null,
        accuracy: item.assertividade ?? null,
        verified: item.verificado ?? null,
      }));
    push("phones", phones, { sourceDetail: "Base de contatos Econodata", confidence: "media" });
    push("registryEmail", basicContacts.emailReceita, {
      sourceDetail: "Receita Federal",
      confidence: "alta",
    });
    push("sectorEmails", basicContacts.emailsValidadosSetores, {
      sourceDetail: "E-mails validados",
      confidence: "alta",
    });
    const publicEmails = (basicContacts.emailsPublicos ?? [])
      .filter((item) => item?.email)
      .map((item) => ({ email: item.email ?? "", origin: item.origem ?? null }));
    push("publicEmails", publicEmails, {
      sourceDetail: "E-mails públicos",
      confidence: "baixa",
    });
  }

  // --- contatosAvancados ------------------------------------------------------------------
  const advanced = company.contatosAvancados;
  if (advanced) {
    const websites = (advanced.websites ?? [])
      .filter((item) => item?.dominio)
      .map((item) => ({
        domain: item.dominio ?? "",
        accuracy: item.assertividade ?? null,
        valid: item.valido ?? null,
      }));
    push("websites", websites, { sourceDetail: "Rastreio de domínios", confidence: "media" });
    const social = (advanced.redesSociais ?? [])
      .filter((item) => item?.dominio)
      .map((item) => ({ network: item.rede ?? "", url: item.dominio ?? "" }));
    push("socialProfiles", social, { sourceDetail: "Presença digital", confidence: "media" });
    const total = advanced.decisores?.total;
    if (typeof total === "number" && total > 0) {
      // Honestidade sobre o que NÃO veio (doc 14 §1.2 princípio 5): o preview do bucket é
      // capado, então guardar o total da fonte é o que permite a tela dizer "5 de 4.103
      // trazidos" em vez de deixar o usuário achar que a empresa tem 5 decisores.
      push("decisionMakerCount", total, {
        sourceDetail: "Base de decisores Econodata",
        confidence: "media",
      });
    }
  }

  return fields;
}

// --- Pessoas ------------------------------------------------------------------------------------

export interface NormalizedContact {
  name: string;
  title: string | null;
  emails: string[];
  decisionLevel: string | null;
  department: string | null;
  linkedinUrl: string | null;
  photoUrl: string | null;
  observedAt: string | null;
  /** `Decisor` | `Colaborador` — usado pela sugestão de hierarquia (escopo 7). */
  kind: string | null;
}

/**
 * Normaliza uma `Pessoa` da Econodata para o vocabulário do CRM.
 *
 * Aqui moram três dos erros do cliente antigo, agora corrigidos com o contrato real:
 *   - `cargos` é ARRAY (o antigo lia `cargo`); usamos o primeiro como `title` e preservamos os
 *     demais implicitamente pela ordem de relevância da própria API;
 *   - `emails` é ARRAY ou `null` (o antigo lia `email` string);
 *   - **não existe `telefone` no decisor** — o antigo inventava `phones: [d.telefone]`, que
 *     seria sempre `[undefined]`. Telefone é da EMPRESA (`contatosBasicos.telefones`), e é lá
 *     que ele é gravado agora.
 *
 * `classificacaoMacro` vira `department`: é a área funcional da pessoa ("Financeiro",
 * "Compras"), que é exatamente o que a coluna `people.department` sempre quis dizer.
 */
export function normalizeEconodataPerson(person: EconodataPessoa): NormalizedContact | null {
  const name = person.nome?.trim();
  if (!name) return null;
  const linkedin = (person.redesSociais ?? []).find(
    (entry) => (entry?.rede ?? "").toLowerCase() === "linkedin",
  );
  const linkedinUrl = linkedin?.url ?? null;
  return {
    name,
    title: person.cargos?.[0]?.trim() || null,
    emails: (person.emails ?? []).filter((email): email is string => Boolean(email?.trim())),
    decisionLevel: person.nivelDecisao?.trim() || null,
    department: person.classificacaoMacro?.[0]?.trim() || null,
    linkedinUrl: linkedinUrl
      ? linkedinUrl.startsWith("http")
        ? linkedinUrl
        : `https://${linkedinUrl}`
      : null,
    photoUrl: person.urlFoto ?? null,
    observedAt: person.dataDado ?? null,
    kind: person.tipo ?? null,
  };
}

/**
 * Ordem de senioridade dos níveis de decisão da Econodata, do topo para a base. É o insumo da
 * **sugestão automática** de "reporta a" (escopo 7): a sugestão liga cada pessoa à pessoa mais
 * próxima acima dela na mesma empresa.
 *
 * As chaves vêm sem acento e em maiúsculas porque é assim que a normalização compara — a API
 * devolve "COORDENAÇÃO E SUPERVISÃO" e "GERÊNCIA" com acento.
 */
export const DECISION_LEVEL_RANK: Record<string, number> = {
  "C-LEVEL": 0,
  DIRECAO: 1,
  GERENCIA: 2,
  "COORDENACAO E SUPERVISAO": 3,
  OPERACIONAIS: 4,
};

export function decisionLevelRank(level: string | null | undefined): number | null {
  if (!level) return null;
  const normalized = level
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  return DECISION_LEVEL_RANK[normalized] ?? null;
}
