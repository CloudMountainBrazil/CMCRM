import type { CnaeSecondaryEntry, EnrichedAddress } from "db";

/**
 * Sócio do quadro societário (QSA) publicado pela Receita Federal, na forma que este produto
 * usa. Fase 4 do doc 19 — os achados A03/A04 do inventário são sobre exatamente este objeto:
 * o `document` de uma pessoa jurídica é a **raiz de 8 dígitos**, não um CNPJ, e ele tem o
 * mesmo formato quando o sócio está no exterior. Quem separa os dois é `kind`, calculado por
 * `classifyPartner` a partir da qualificação e do país — nunca do tamanho do documento.
 */
export interface CnpjPartner {
  name: string;
  /** CPF **mascarado** (`***981437**`) para pessoa física; raiz de 8 dígitos para pessoa jurídica. */
  document: string | null;
  qualification: string | null;
  country: string | null;
  kind: "pessoa-fisica" | "pessoa-juridica-nacional" | "pessoa-juridica-exterior";
  /** `data_entrada_sociedade`. */
  joinedOn: string | null;
  /** `faixa_etaria` — a Receita não publica data de nascimento, só a faixa. */
  ageRange: string | null;
  /** `nome_representante_legal` — vazio na maioria dos registros (representante só existe para menor/incapaz). */
  legalRepresentativeName: string | null;
  legalRepresentativeQualification: string | null;
}

/** Regime tributário por ano (`regime_tributario`) — a Receita publica um histórico, não um valor atual só. */
export interface CnpjTaxRegimeYear {
  year: number;
  taxationMethod: string | null;
}

/** Simples/MEI carregam status E as datas de opção/exclusão juntos — nunca um sem o outro. */
export interface CnpjSimplesStatus {
  optIn: boolean | null;
  optInDate: string | null;
  exclusionDate: string | null;
}

/**
 * Resultado real de enriquecimento — mesmo shape persistido em `organizations`/`companies`
 * (migration 0022) e devolvido pelos endpoints de preview.
 *
 * `source` continua fixo em `"brasilapi"` desde a TAREFA X2 (Fase 2): não é mais o nome de um
 * fornecedor (o dado passou a vir do data-proxy do CMSaaS, que escolhe entre `opencnpj`,
 * `minhareceita` ou `brasilapi` por trás), é a CATEGORIA que `EnrichmentService` usa na regra
 * de precedência fixa contra a Econodata (`BRASILAPI_PRECEDENCE`) — mudar este valor quebraria
 * essa regra sem necessidade. O fornecedor REAL e a data real da observação vêm em
 * `provider`/`observedAt`, novos nesta fase.
 */
export interface CnpjEnrichmentResult {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  cnaeCode: string | null;
  cnaeDescription: string | null;
  cnaeSecondary: CnaeSecondaryEntry[];
  registrationStatus: string | null;
  /** `motivo_situacao_cadastral` + `descricao_motivo_situacao_cadastral`. */
  registrationStatusReason: string | null;
  /** `data_situacao_cadastral`. */
  registrationStatusDate: string | null;
  legalNature: string | null;
  /** `codigo_natureza_juridica`. */
  legalNatureCode: string | null;
  companySize: string | null;
  /** `codigo_porte`. */
  companySizeCode: string | null;
  address: EnrichedAddress | null;
  /** `codigo_municipio_ibge` — não cabe em `EnrichedAddress` (é código, não texto de endereço). */
  municipalityIbgeCode: string | null;
  /** Fase 4 (doc 19): quadro de sócios real, base das regras de grupo econômico. */
  partners: CnpjPartner[];
  /** `matriz` | `filial` | `null` — o que a Receita publica em `descricao_identificador_matriz_filial`. */
  branchType: "matriz" | "filial" | null;
  /** `capital_social`. */
  shareCapital: number | null;
  /** `ddd_telefone_1`/`ddd_telefone_2`, sem formatação — já vêm concatenados DDD+número. */
  phones: string[];
  /** `email` — frequentemente nulo na base da Receita. */
  email: string | null;
  /** `data_inicio_atividade`. */
  openedOn: string | null;
  simplesStatus: CnpjSimplesStatus | null;
  meiStatus: CnpjSimplesStatus | null;
  taxRegimeHistory: CnpjTaxRegimeYear[];
  source: "brasilapi";
  /**
   * TAREFA X2 (Fase 2) — o fornecedor REAL que o data-proxy do CMSaaS usou nesta chamada
   * (`"opencnpj"` | `"minhareceita"` | `"brasilapi"`, o que o proxy informar). `null` quando o
   * resultado não vem de uma chamada ao proxy (não deveria acontecer em `found`, mas o tipo
   * fica honesto para quem testar com fixture incompleta).
   */
  provider: string | null;
  /**
   * TAREFA X2 — quando o PROXY observou este dado (`fetched_at`), não quando o CMCRM
   * consultou. Antes desta fase a BrasilAPI direta nunca informava isso (sempre `null` em
   * `fieldsFromBrasilApi`); agora alimenta `EnrichedField.observedAt` de verdade, inclusive
   * para resposta `stale` do cache do proxy (a data antiga é o próprio rótulo de "não é de
   * agora").
   */
  observedAt: string | null;
}
