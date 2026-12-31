import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { removerSociosCandidatosNaoUsados, sociosAcompanhamAConta } from "./socios-candidatos.js";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { assertOwnerAssignable } from "./owner-assignable.js";
import { groupVisibleTo } from "../economic-groups/group-visibility.js";
import {
  isOwnRowsProfile,
  resolveCompanyReadCondition,
  resolveOwnerRowCondition,
  resolveOwnRowsViewer,
} from "../permissions/row-scope.js";
import { withTenant, type Database, type TenantContext } from "db";
import { TREND_WINDOW_DAYS } from "../../common/trend-window.js";
import { KYSELY_DB } from "../../db/db.module.js";
import { resolveWholeAccountCondition } from "../permissions/account-visibility.js";
import { AccountIntelligenceService } from "../account-intelligence/account-intelligence.service.js";
import {
  completenessTrend,
  countTrend,
  notaDaSerie,
  type CompletenessTrendDto,
  type CountTrendDto,
} from "../analytics/registry-summary.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
import { CustomFieldValuesService } from "../custom-fields/custom-field-values.service.js";
import {
  loadCustomFieldListColumns,
  setManyCustomFieldsOnCreate,
} from "../custom-fields/custom-field-write.js";
import { resolveCustomFieldListFilterIds } from "../custom-fields/custom-field-filter.js";
import { FIELD_TO_COMPANY_COLUMN } from "../enrichment/enrichment-fields.js";
import { EnrichmentService } from "../enrichment/enrichment.service.js";
import { CnpjEnrichmentService } from "../cnpj-enrichment/cnpj-enrichment.service.js";
import { isValidCnpj, normalizeCnpj } from "../cnpj-enrichment/cnpj.util.js";
import {
  analyzeEconomicLink,
  cnpjRoot,
  companyNameFrom,
  type EconomicLinkAnalysis,
  type ExistingCompanySummary,
} from "../cnpj-enrichment/economic-link.js";
import type {
  CnpjEnrichmentResult,
  CnpjPartner,
} from "../cnpj-enrichment/cnpj-enrichment.types.js";
import type { CreateCompanyDto } from "./dto/create-company.dto.js";
import type { UpdateCompanyDto } from "./dto/update-company.dto.js";
import { assertNotArchived, assertOrgAdminForUnarchive } from "../permissions/archive.js";
import { hasCapability } from "../permissions/capability.js";
import {
  enqueueAutomationRuns,
  enqueueFieldChangeRuns,
} from "../automations/automation-enqueue.js";
import {
  buildAutomationSnapshot,
  readNativeFields,
  diffNativeFields,
  isEntityArchivedForAutomation,
} from "../automations/automation-snapshot.js";
import { contemPalavras } from "../shared/contem-palavras.js";

/**
 * `IMPORT_MAX_ROWS_PER_FILE` (doc 10 §3, critério "import de lista respeitando o limite/
 * permite do plano): a governança real de planos/limites do CMCRM é responsabilidade do
 * CMSaaS (doc 07 §2.19, decisão fechada #9 — "limites por plano... configurados e aplicados
 * via CMSaaS"), e essa integração só existe na Fase 12 (`billing`/`platform-operations`).
 * Fabricar uma consulta real ao CMSaaS aqui violaria doc 00 §5 regra 7 (nenhuma integração
 * externa conta como concluída só por mock) — não há credencial/endpoint real disponível
 * ainda. Em vez de simular o limite no frontend (que seria voltar a "filtro em memória",
 * exatamente o que este critério de validação proíbe para busca), o limite abaixo é
 * REAL e aplicado pelo backend (rejeita com 400 de verdade, testado em e2e) — placeholder
 * honesto, documentado como tal, a ser substituído pelo limite real consultado do CMSaaS na
 * Fase 12 (registrado em doc 10 §6).
 */
export const IMPORT_MAX_ROWS_PER_FILE = Number(process.env.COMPANIES_IMPORT_MAX_ROWS ?? 2000);

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Campos nativos elegíveis a disparar
 * `mudanca_campo` — chave igual ao nome da COLUNA (convenção já usada pelos testes isolados
 * do motor, `automations.spec.ts`), não ao alias camelCase do DTO/`selectDetail`.
 */
/** `undefined` = ausente (não mexe); `""`/só espaços/`null` = apagar (`null`); senão o valor. */
function normalizarTaxIdVazio(taxId: string | null | undefined): string | null | undefined {
  if (taxId === undefined) return undefined;
  return taxId?.trim() ? taxId : null;
}

interface ImportRow {
  name: string;
  segment?: string;
  taxId?: string;
  sector?: string;
  domain?: string;
  rowNumber: number;
  /** U-CRMB-22 onda 1 — colunas `custom:<key>` do cabeçalho, célula a célula (vazia = ausente do Record). */
  customValues: Record<string, string>;
}

export interface ImportResult {
  imported: number;
  skipped: { row: number; reason: string; existingCompanyId?: string }[];
  /**
   * U-CRMB-22 onda 1 — erro de TIPO numa coluna `custom:<key>` (ex.: texto numa coluna de
   * campo 'number') nunca descarta a linha: é metadado opcional, diferente de CNPJ (chave de
   * negócio). A empresa é importada igual; o valor daquele campo específico só não é gravado.
   */
  customFieldWarnings: { row: number; key: string; reason: string }[];
}

/**
 * Fase 4 do doc 14 (escopo 4) — colunas de enriquecimento que a LISTA e a FICHA passam a
 * devolver. O achado do escopo era este: `selectDetail` já devolvia `cnaeCode`,
 * `registrationStatus`, `companySize`, `address` e `enrichedAt` desde a migration 0022, e o
 * `CompanyDetailDto` do frontend **não declarava nenhum** — o dado era buscado, gravado,
 * trafegado e descartado na UI. Agora os dois lados declaram, e a lista ganha as colunas
 * escalares novas (headcount, faturamento, porte de negócio) para poder filtrar.
 */
const COMPANY_ENRICHMENT_COLUMNS = [
  "companies.cnae_code as cnaeCode",
  "companies.cnae_description as cnaeDescription",
  "companies.registration_status as registrationStatus",
  "companies.company_size as companySize",
  "companies.business_size as businessSize",
  "companies.headcount",
  "companies.headcount_min as headcountMin",
  "companies.headcount_max as headcountMax",
  "companies.annual_revenue as annualRevenue",
  "companies.annual_revenue_min as annualRevenueMin",
  "companies.annual_revenue_max as annualRevenueMax",
  "companies.enrichment_source as enrichmentSource",
  "companies.enrichment_sources as enrichmentSources",
  "companies.enriched_at as enrichedAt",
] as const;

/**
 * Fase 4 do doc 19 — o que a tela recebe ao digitar um CNPJ, antes de criar coisa nenhuma:
 * o enriquecimento real e o veredito de vínculo econômico, com a holding já resolvida pelo
 * nome (a raiz de 8 dígitos do QSA não diz quem é a empresa).
 */
export interface CompanyCnpjAnalysis extends Omit<EconomicLinkAnalysis, "holding"> {
  enrichment: CnpjEnrichmentResult;
  holding:
    | (EconomicLinkAnalysis["holding"] & {
        legalName: string | null;
        registrationStatus: string | null;
        /** Preenchido quando a holding JÁ é uma empresa deste tenant — o grupo reaproveita, não duplica. */
        existingCompanyId: string | null;
      })
    | null;
}

/** Carteira: o aviso de duplicidade continua, sem dado de empresa de outra pessoa. */
const CNPJ_FORA_DA_CARTEIRA =
  "já existe uma empresa com este CNPJ, fora da sua carteira; fale com o gestor";
const RAIZ_FORA_DA_CARTEIRA =
  "Já existe empresa com esta raiz de CNPJ, fora da sua carteira; fale com o gestor.";

/**
 * Dona de `companies` (doc 10 §2 item 3) — nenhum outro módulo consulta esta tabela direto.
 */
@Injectable()
export class CompaniesService {
  private readonly logger = new Logger(CompaniesService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CnpjEnrichmentService) private readonly cnpjEnrichment: CnpjEnrichmentService,
    @Inject(AccountIntelligenceService)
    private readonly accountIntelligence: AccountIntelligenceService,
    @Inject(EnrichmentService) private readonly enrichment: EnrichmentService,
    @Inject(HealthSeriesService) private readonly healthSeries: HealthSeriesService,
    @Inject(CustomFieldValuesService) private readonly customFieldValues: CustomFieldValuesService,
  ) {}

  /** "Melhor esforço" real (doc 12 §3 Fase 16) — uma falha aqui NUNCA impede a empresa de ser criada/editada, só fica registrada em log. */
  private async triggerAccountIntelligence(
    tenantContext: TenantContext,
    viewerEmail: string,
    company: { id: string; taxId: string | null; domain: string | null; name: string },
  ) {
    try {
      await this.accountIntelligence.enrich(tenantContext, viewerEmail, company, "automatico");
    } catch (err) {
      this.logger.warn(
        `enriquecimento automático de inteligência de conta falhou para empresa ${company.id} (melhor esforço, doc 12 Fase 16): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Filtros de enriquecimento aplicados **no banco** (escopo 4: "colunas/filtros na lista").
   *
   * Deliberadamente no servidor, e não em memória como os filtros de segmento/responsável que a
   * `CompaniesPage` faz hoje: aqueles operam sobre a página já carregada e só enxergam os
   * valores que por acaso estão nela. "Mostre as empresas com situação cadastral irregular" que
   * só olhasse as 500 primeiras linhas seria pior que não ter o filtro — é justamente a
   * pergunta de risco comercial que precisa varrer a base inteira.
   */
  async list(
    tenantContext: TenantContext,
    query?: string,
    filters?: {
      /** Só empresas com situação cadastral de risco (baixada/inapta/suspensa/nula). */
      irregularOnly?: boolean;
      businessSize?: string;
      headcountMin?: number;
      headcountMax?: number;
      /** 'enriquecida' | 'nao-enriquecida' */
      enrichment?: string;
      /**
       * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW/poder de compra comparáveis entre
       * contas. Faixa aplica SÓ sobre `sow_percent` real (nunca sobre "sem estimativa" — um
       * filtro de faixa não deve devolver quem não tem base nenhuma). `*SemEstimativa` é o
       * filtro oposto e explícito, nunca inferido de faixa vazia.
       */
      sowMin?: number;
      sowMax?: number;
      sowSemEstimativa?: boolean;
      /** 'alto' | 'medio' | 'baixo' */
      purchasingPowerLevel?: string;
      purchasingPowerSemEstimativa?: boolean;
      /** 'sow' | 'poder_compra' — ausente mantém a ordenação de hoje (busca ou created_at). */
      sortBy?: string;
      sortDir?: "asc" | "desc";
      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026) — default `false`: empresa arquivada some da
       * listagem (mesmo padrão de `AiKnowledgeService.list`). Chamada interna de agregação
       * (`economic-groups.service.ts`, `analytics.service.ts`) não passa este filtro e
       * continua vendo só não-arquivadas, que é o comportamento correto para contagem/KPI.
       */
      includeArchived?: boolean;
      /**
       * Obra "Dono e pipeline" (16/11/2026) — só contas SEM responsável (`owner_user_id is null`)
       * e nunca arquivadas: é a fila que o card do Meu Dia e o filtro "Sem responsável" abrem.
       * Casa com o índice parcial `companies_sem_dono_idx` (migration 0120). Um dono inativo
       * NÃO é "sem dono" (D3 do plano): a definição é a coluna nula.
       */
      semDono?: boolean;
      /**
       * U-CRMB-22 onda 4 (FILTRO DE LISTA por campo personalizado, dono 09/11/2026) — os
       * dois sempre juntos (`customFieldValue` vazio sem `customFieldId` não filtra nada,
       * `customFieldId` sem `customFieldValue` é 400: "customFieldValue é obrigatório").
       */
      customFieldId?: string;
      customFieldValue?: string;
    },
    /**
     * Obra F2 C4 — opcional e no FIM da assinatura de propósito: `economic-groups.service.ts`
     * e `analytics.service.ts` já chamam `this.companies.list(tenantContext)` para agregação
     * interna (nunca leem `aiModel`) — inserir um parâmetro obrigatório no meio teria quebrado
     * os 4 call sites existentes. Sem `viewerEmail`, o padrão é esconder `aiModel` (mesma
     * postura segura do achado M3: na dúvida, nega governança, nunca libera por omissão).
     */
    viewerEmail?: string,
  ) {
    const canSeeAiCost = viewerEmail
      ? await this.accountIntelligence.viewerHasAiGovernance(tenantContext, viewerEmail)
      : false;
    const rows = await withTenant(this.db, tenantContext, async (trx) => {
      // Estimativas da IA (e o filtro/ordem por elas) só de conta que a pessoa vê inteira.
      const wholeAccount = viewerEmail
        ? await resolveWholeAccountCondition(trx, viewerEmail, sql.ref("companies.id"))
        : null;
      let builder = trx
        .selectFrom("companies")
        .leftJoin("users", "users.id", "companies.owner_user_id")
        .leftJoin("economic_groups", "economic_groups.id", "companies.economic_group_id")
        // Obra F2 C4 — `LEFT JOIN` (nunca `JOIN`): empresa sem nenhuma análise de IA tem que
        // continuar na lista, com as colunas de estimativa vindas `null` do join — é
        // exatamente o sinal que materializa "sem estimativa" sem precisar de um `CASE`
        // adicional para o caso "nunca gerado".
        .leftJoin("account_intelligence_snapshots", (join) => {
          const on = join.onRef("account_intelligence_snapshots.company_id", "=", "companies.id");
          return wholeAccount ? on.on(wholeAccount) : on;
        })
        .select([
          "companies.id",
          "companies.name",
          "companies.legal_name as legalName",
          "companies.tax_id as taxId",
          "companies.domain",
          "companies.sector",
          "companies.segment",
          "companies.type",
          "companies.owner_user_id as ownerUserId",
          "users.name as ownerName",
          "companies.relationship_status as relationshipStatus",
          "companies.potential",
          "companies.last_interaction_at as lastInteractionAt",
          "companies.next_action as nextAction",
          "companies.tags",
          "companies.economic_group_id as economicGroupId",
          "economic_groups.name as economicGroupName",
          "companies.created_at as createdAt",
          "companies.archived_at as archivedAt",
          ...COMPANY_ENRICHMENT_COLUMNS,
          "account_intelligence_snapshots.sow_percent as sowPercent",
          "account_intelligence_snapshots.purchasing_power_level as purchasingPowerLevel",
          "account_intelligence_snapshots.confidence as aiConfidence",
          "account_intelligence_snapshots.generated_at as aiGeneratedAt",
          "account_intelligence_snapshots.model as aiModel",
        ]);

      // CRM-B (dono, 06/12/2026): Executivo/Visualizador só as próprias contas. A fila "sem
      // responsável" (`semDono`) é o caminho de adoção e fica de fora do recorte por desenho.
      const ownerScope =
        viewerEmail && !filters?.semDono
          ? await resolveOwnerRowCondition(trx, viewerEmail, "companies")
          : null;
      if (ownerScope) builder = builder.where(ownerScope);

      if (!filters?.includeArchived || filters?.semDono) {
        builder = builder.where("companies.archived_at", "is", null);
      }
      if (filters?.semDono) {
        builder = builder.where("companies.owner_user_id", "is", null);
      }
      if (filters?.customFieldId) {
        if (!filters.customFieldValue) {
          throw new BadRequestException("informe o valor do campo personalizado escolhido");
        }
        const ids = await resolveCustomFieldListFilterIds(
          trx,
          tenantContext.organizationId,
          "company",
          filters.customFieldId,
          filters.customFieldValue,
        );
        builder =
          ids.length > 0
            ? builder.where("companies.id", "in", ids)
            : builder.where(sql<boolean>`false`);
      }
      if (filters?.irregularOnly) {
        // Mesma lista de `isIrregularRegistration` (`enrichment-fields.ts`), aplicada no banco.
        // A comparação é sem acento e em maiúsculas porque as duas fontes escrevem diferente:
        // a BrasilAPI devolve "Baixada", a Econodata devolve "BAIXADA".
        builder = builder.where(
          sql<boolean>`upper(f_unaccent(coalesce(companies.registration_status, ''))) in ('BAIXADA', 'INAPTA', 'SUSPENSA', 'NULA')`,
        );
      }
      if (filters?.businessSize) {
        builder = builder.where("companies.business_size", "=", filters.businessSize);
      }
      if (filters?.headcountMin !== undefined) {
        builder = builder.where("companies.headcount", ">=", filters.headcountMin);
      }
      if (filters?.headcountMax !== undefined) {
        builder = builder.where("companies.headcount", "<=", filters.headcountMax);
      }
      if (filters?.enrichment === "enriquecida") {
        builder = builder.where("companies.enriched_at", "is not", null);
      } else if (filters?.enrichment === "nao-enriquecida") {
        builder = builder.where("companies.enriched_at", "is", null);
      }

      // Obra F2 C4 — `$if` (mesmo combinador já usado em `people.service.ts`/
      // `health-series.service.ts`) em vez de `if`/`else` imperativo: preserva o tipo do
      // builder a cada passo sem precisar reatribuir `builder =` oito vezes, e não soma à
      // complexidade cognitiva do método do mesmo jeito que um bloco `if` faz.
      const sowRangeActive = !filters?.sowSemEstimativa;
      builder = builder
        .$if(Boolean(filters?.sowSemEstimativa), (qb) =>
          qb.where("account_intelligence_snapshots.sow_percent", "is", null),
        )
        .$if(sowRangeActive && filters?.sowMin !== undefined, (qb) =>
          qb.where("account_intelligence_snapshots.sow_percent", ">=", String(filters?.sowMin)),
        )
        .$if(sowRangeActive && filters?.sowMax !== undefined, (qb) =>
          qb.where("account_intelligence_snapshots.sow_percent", "<=", String(filters?.sowMax)),
        )
        .$if(Boolean(filters?.purchasingPowerSemEstimativa), (qb) =>
          qb.where("account_intelligence_snapshots.purchasing_power_level", "is", null),
        )
        .$if(
          !filters?.purchasingPowerSemEstimativa && Boolean(filters?.purchasingPowerLevel),
          (qb) =>
            qb.where(
              "account_intelligence_snapshots.purchasing_power_level",
              "=",
              filters!.purchasingPowerLevel!,
            ),
        );

      const trimmed = query?.trim();
      if (trimmed) {
        // Busca full-text real (FTS + pg_trgm, ADR 0002 §3.7) — nunca filtro em array em
        // memória (doc 10 §3, critério de validação explícito da Fase 2). `websearch_to_
        // tsquery` tolera texto livre digitado por usuário (sem exigir sintaxe de operador);
        // `f_unaccent(name) % termo` (pg_trgm) cobre erro de digitação/busca parcial que FTS
        // sozinho não pega — mesmo padrão comprovado no Spike 2.
        const trechoDoNome = contemPalavras(
          trimmed,
          sql`companies.name`,
          sql`companies.trade_name`,
          sql`companies.legal_name`,
        );
        builder = builder.where(
          sql<boolean>`((companies.search_vector @@ websearch_to_tsquery('portuguese', ${trimmed})) or (f_unaccent(companies.name) % f_unaccent(${trimmed})) or ${trechoDoNome})`,
        );
      }

      // Obra F2 C4 (decisão do dono C4-6) — "sem estimativa" SEMPRE ao fim, nos dois sentidos.
      // Postgres só faz isso por padrão em ASC (NULLS LAST é o default ali); em DESC o default
      // é NULLS FIRST, por isso o `nulls last` explícito nos dois ramos, não só no desc.
      if (filters?.sortBy === "sow") {
        const dir = filters.sortDir === "desc" ? sql`desc` : sql`asc`;
        builder = builder.orderBy(
          sql`account_intelligence_snapshots.sow_percent ${dir} nulls last`,
        );
      } else if (filters?.sortBy === "poder_compra") {
        const dir = filters.sortDir === "desc" ? sql`desc` : sql`asc`;
        builder = builder.orderBy(
          sql`(case account_intelligence_snapshots.purchasing_power_level when 'baixo' then 1 when 'medio' then 2 when 'alto' then 3 else null end) ${dir} nulls last`,
        );
      } else if (trimmed) {
        builder = builder
          .orderBy(
            sql`ts_rank(companies.search_vector, websearch_to_tsquery('portuguese', ${trimmed}))`,
            "desc",
          )
          .orderBy("companies.name");
      } else {
        builder = builder.orderBy("companies.created_at", "desc");
      }

      const listRows = await builder.limit(500).execute();
      // U-CRMB-22-LISTA (dono 09/11/2026) — coluna de campo personalizado (`show_in_list`),
      // uma consulta em lote na MESMA trx para a página inteira (nunca N por linha).
      const customFieldsByEntityId = await loadCustomFieldListColumns(
        trx,
        "company",
        listRows.map((row) => row.id),
      );
      return listRows.map((row) => ({
        ...row,
        customFields: customFieldsByEntityId.get(row.id) ?? {},
      }));
    });

    // Obra F2 C4 — mesmo critério de `AccountIntelligenceService.getPanel` (achado M3, Fase 6
    // do doc 14): `model` da análise é dado de governança de IA, não vai para quem não tem
    // `ai.governance`. `sowPercent`/`purchasingPowerLevel`/`aiConfidence`/`aiGeneratedAt`
    // continuam visíveis — são a própria resposta à decisão do dono, não custo/modelo.
    return canSeeAiCost ? rows : rows.map((row) => ({ ...row, aiModel: null }));
  }

  /**
   * **A carteira contada NO BANCO** (doc 21 Fase 2).
   *
   * A faixa de Empresas somava `companies.filter(...)` sobre a lista já carregada — e `list()`
   * acima corta em 500 linhas, sem paginação. Numa organização com mais de 500 empresas o
   * denominador que a Fase 1 levou para a `scale` do cartão ("412 de 900") virava
   * silenciosamente "de 500": um número errado com cara de exato, justamente na linha que
   * existe para ancorar o percentual e torná-lo acionável.
   *
   * Uma varredura só, com `count(*) filter`, dentro do mesmo `withTenant` — o RLS por
   * organização continua sendo quem delimita, exatamente como em `list()`. Os predicados são
   * os MESMOS da varredura diária (`pipeline-health-snapshot.ts`) e os mesmos que a tela
   * aplicava em memória (`Boolean(taxId)` = não nulo e não vazio), para que o valor de hoje e
   * o ponto de ontem sejam o mesmo número medido de dois lugares.
   */
  async countPortfolio(tenantContext: TenantContext, viewerEmail?: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // CRM-B: quem só enxerga as próprias contas recebe a contagem delas, igual à lista.
      const ownerScope = viewerEmail
        ? await resolveOwnerRowCondition(trx, viewerEmail, "companies")
        : null;
      const result = await sql<{
        total: string;
        with_cnpj: string;
        with_owner: string;
        enriched: string;
      }>`
        select
          count(*) as total,
          count(*) filter (where tax_id is not null and tax_id <> '') as with_cnpj,
          count(*) filter (where owner_user_id is not null) as with_owner,
          count(*) filter (where enriched_at is not null) as enriched
        from companies
        where companies.archived_at is null
        ${ownerScope ? sql`and ${ownerScope}` : sql``}
      `.execute(trx);
      const row = result.rows[0];
      return {
        total: Number(row?.total ?? 0),
        withCnpj: Number(row?.with_cnpj ?? 0),
        withOwner: Number(row?.with_owner ?? 0),
        enriched: Number(row?.enriched ?? 0),
      };
    });
  }

  /**
   * `GET /companies/summary` — a faixa de Empresas com variação e série (doc 21 Fase 2).
   *
   * Valor de hoje contado no banco; período anterior e série vindos dos snapshots diários,
   * quando existirem. Os quatro campos de completude usam variação em PONTOS PERCENTUAIS
   * (o cartão mostra "46%", e "+25%" ali responderia outra pergunta); só "Empresas" é
   * contagem e usa variação relativa.
   *
   * A série carrega o recorte de perfil de `HealthSeriesService`: o snapshot é da organização
   * inteira, então quem enxerga só a própria carteira recebe o valor de hoje — que é o mesmo
   * que a lista da tela já mostra — e uma nota no lugar da série.
   */
  async portfolioSummary(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{
    total: CountTrendDto;
    withCnpj: CompletenessTrendDto;
    withOwner: CompletenessTrendDto;
    enriched: CompletenessTrendDto;
    seriesAvailable: boolean;
    note: string | null;
    generatedAt: string;
  }> {
    const [atual, serie] = await Promise.all([
      this.countPortfolio(tenantContext, viewerEmail),
      this.healthSeries.read(tenantContext, viewerEmail, TREND_WINDOW_DAYS, {
        somenteAteOntem: true,
      }),
    ]);
    const pts = serie.points;
    const total = countTrend(atual.total, pts, (m) => m.companiesTotal, "maior-e-melhor");
    return {
      total,
      withCnpj: completenessTrend(
        atual.withCnpj,
        atual.total,
        pts,
        (m) => m.companiesWithCnpj,
        (m) => m.companiesTotal,
      ),
      withOwner: completenessTrend(
        atual.withOwner,
        atual.total,
        pts,
        (m) => m.companiesWithOwner,
        (m) => m.companiesTotal,
      ),
      enriched: completenessTrend(
        atual.enriched,
        atual.total,
        pts,
        (m) => m.companiesEnriched,
        (m) => m.companiesTotal,
      ),
      seriesAvailable: !serie.restricted && total.sparkline.length > 0,
      note: notaDaSerie(pts.length, TREND_WINDOW_DAYS, serie.restricted),
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Seleção de detalhe com os mesmos aliases camelCase em `list`/`findById`/`create`/
   * `update` — achado real desta fase: `.returningAll()` num INSERT/UPDATE do Kysely devolve
   * as colunas cruas (`snake_case`, sem o join com `users` para `ownerName`), formato
   * diferente do que `CompanyDetailDto` (frontend) espera; reusar esta seleção depois do
   * insert/update evita a UI quebrar silenciosamente (`company.nextAction`, etc. viravam
   * `undefined` depois de criar/editar, sem erro nenhum — só descoberto rodando o e2e real).
   */
  /** Lê só os campos nativos elegíveis a gancho de automação, com a chave igual ao nome da coluna. */
  private async readAutomationNativeFields(
    trx: Transaction<Database>,
    id: string,
  ): Promise<Record<string, unknown>> {
    return (await readNativeFields(trx, "company", id))!;
  }

  /**
   * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Chamado DEPOIS da escrita, dentro da
   * MESMA transação. "Registro arquivado não dispara regra" (D-AUTOMACOES) é checado aqui —
   * nunca antes da escrita, porque o PRÓPRIO `update()` pode ser o que arquiva a empresa
   * nesta chamada (e aí não dispara nem para os outros campos editados junto).
   */
  private async triggerFieldChangeAutomation(
    trx: Transaction<Database>,
    organizationId: string,
    companyId: string,
    before: Record<string, unknown>,
  ): Promise<void> {
    if (await isEntityArchivedForAutomation(trx, "company", companyId)) return;
    const after = await this.readAutomationNativeFields(trx, companyId);
    const changed = diffNativeFields(before, after);
    if (changed.length === 0) return;
    const snapshot = await buildAutomationSnapshot(trx, "company", companyId, after);
    await enqueueFieldChangeRuns(
      trx,
      organizationId,
      "company",
      companyId,
      changed,
      snapshot,
      `${companyId}:${new Date().toISOString()}`,
    );
  }

  private selectDetail(trx: Transaction<Database>, id: string) {
    return trx
      .selectFrom("companies")
      .leftJoin("users", "users.id", "companies.owner_user_id")
      .leftJoin("economic_groups", "economic_groups.id", "companies.economic_group_id")
      .select([
        "companies.id",
        "companies.name",
        "companies.legal_name as legalName",
        "companies.tax_id as taxId",
        "companies.domain",
        "companies.sector",
        "companies.segment",
        "companies.type",
        "companies.owner_user_id as ownerUserId",
        "users.name as ownerName",
        "companies.relationship_status as relationshipStatus",
        "companies.potential",
        "companies.last_interaction_at as lastInteractionAt",
        "companies.last_interaction_summary as lastInteractionSummary",
        "companies.next_action as nextAction",
        "companies.origin",
        "companies.tags",
        "companies.economic_group_id as economicGroupId",
        "economic_groups.name as economicGroupName",
        "companies.cnae_secondary as cnaeSecondary",
        "companies.legal_nature as legalNature",
        "companies.address",
        "companies.is_strategic as isStrategic",
        ...COMPANY_ENRICHMENT_COLUMNS,
        "companies.created_at as createdAt",
        "companies.updated_at as updatedAt",
        "companies.archived_at as archivedAt",
      ])
      .where("companies.id", "=", id);
  }

  /**
   * `viewerEmail` opcional (chamadores internos sem sessão não passam): com ele, quem só enxerga
   * as próprias contas (CRM-B) recebe 404 — igual ao inexistente — para conta de outro dono.
   *
   * `options.read` (CRM-L12): só as rotas de LEITURA da ficha passam `true`. O recorte então é o
   * da lista — conta própria OU sem dono; conta de outro dono segue 404. Sem a opção (padrão) o
   * recorte é o estrito de dono, que é o que os guardas de ESCRITA e de vínculo de outros módulos
   * (tarefa, reunião, documento, grupo econômico...) precisam: só o dono.
   */
  /**
   * Dos `ids`, os que `findById` (sem `read`) entregaria a este viewer — mesmo recorte de dono,
   * numa transação só.
   */
  async visibleIds(
    tenantContext: TenantContext,
    viewerEmail: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("companies")
        .select("companies.id")
        .where("companies.id", "in", ids);
      const ownerScope = await resolveOwnerRowCondition(trx, viewerEmail, "companies");
      if (ownerScope) builder = builder.where(ownerScope);
      return new Set((await builder.execute()).map((row) => row.id));
    });
  }

  async findById(
    tenantContext: TenantContext,
    id: string,
    viewerEmail?: string,
    options?: { read?: boolean },
  ) {
    const company = await withTenant(this.db, tenantContext, async (trx) => {
      let builder = this.selectDetail(trx, id);
      const ownerScope = viewerEmail
        ? options?.read
          ? await resolveCompanyReadCondition(trx, viewerEmail)
          : await resolveOwnerRowCondition(trx, viewerEmail, "companies")
        : null;
      if (ownerScope) builder = builder.where(ownerScope);
      return builder.executeTakeFirst();
    });
    if (!company) throw new NotFoundException("empresa não encontrada");
    return company;
  }

  /**
   * Confirma que `economicGroupId` (se informado) é um grupo real do MESMO tenant antes de
   * gravar em `companies.economic_group_id` — achado real de revisão de segurança (doc 12
   * Fase 1): a FK do banco (`economic_groups.id`) não é composta com `organization_id`, e o
   * check de integridade referencial do Postgres roda como dono da tabela, sem RLS — sem
   * esta validação, um id de grupo de OUTRO tenant seria aceito (oráculo de existência
   * cross-tenant + referência pendurada), mesmo a leitura de volta já sendo RLS-scoped.
   * Mesmo padrão de checagem já usado em `EconomicGroupsService.linkCompany`.
   *
   * Carteira: e, com `viewerEmail`, um grupo que a pessoa pode ver ou um grupo vazio. Senão,
   * pôr a própria empresa num grupo alheio bastaria para passar a vê-lo. A resposta é a mesma
   * do grupo inexistente. Sem `viewerEmail` é chamada interna.
   */
  private async assertEconomicGroupAssignable(
    trx: Transaction<Database>,
    economicGroupId: string,
    viewerEmail: string | undefined,
  ) {
    const group = await trx
      .selectFrom("economic_groups")
      .select(["id"])
      .where("id", "=", economicGroupId)
      .executeTakeFirst();
    const visible =
      group &&
      (!viewerEmail ||
        (await groupVisibleTo(trx, viewerEmail, economicGroupId, { emptyAllowed: true })));
    if (!visible) throw new BadRequestException("grupo econômico não encontrado");
    await assertNotArchived(trx, "economic_groups", economicGroupId, "o grupo econômico");
  }

  /**
   * Ids que a pessoa pode LER pela carteira (própria e, para quem atribui, sem responsável).
   * `null`: perfil sem recorte (gestor, administrador, Pré-vendas), que vê tudo.
   */
  private async idsLegiveis(
    trx: Transaction<Database>,
    viewerEmail: string,
    ids: string[],
  ): Promise<Set<string> | null> {
    const condicao = await resolveCompanyReadCondition(trx, viewerEmail);
    if (!condicao) return null;
    if (ids.length === 0) return new Set();
    const linhas = await trx
      .selectFrom("companies")
      .select("companies.id")
      .where("companies.id", "in", ids)
      .where(condicao)
      .execute();
    return new Set(linhas.map((linha) => linha.id));
  }

  /**
   * A-C-01: um CNPJ (normalizado) só existe uma vez por organização. Usado por `create` e por
   * `update` — antes só `create` checava, e o PATCH gravava o CNPJ de outra empresa sem aviso.
   * `exceptId` exclui a própria empresa (gravar de volta o próprio CNPJ não é conflito).
   * Sem índice único (decisão do dono, 06/12/2026): a validação da API resolve.
   */
  private async assertTaxIdFree(
    trx: Transaction<Database>,
    taxId: string | null | undefined,
    viewerEmail: string | undefined,
    exceptId?: string,
  ) {
    const taxIdNormalizado = taxId ? normalizeCnpj(taxId) : "";
    if (taxIdNormalizado.length === 0) return;
    const duplicada = await sql<{ id: string; name: string }>`
      select id, name
      from companies
      where tax_id is not null
        and regexp_replace(tax_id, '\\D', '', 'g') <> ''
        and regexp_replace(tax_id, '\\D', '', 'g') = ${taxIdNormalizado}
        ${exceptId ? sql`and id <> ${exceptId}` : sql``}
      limit 1
    `.execute(trx);
    const existente = duplicada.rows[0];
    if (existente) {
      // Sem `viewerEmail` é chamada interna.
      const legiveis = viewerEmail
        ? await this.idsLegiveis(trx, viewerEmail, [existente.id])
        : null;
      if (legiveis && !legiveis.has(existente.id)) {
        throw new ConflictException({ message: CNPJ_FORA_DA_CARTEIRA });
      }
      throw new ConflictException({
        message: `já existe uma empresa com este CNPJ cadastrada nesta organização: ${existente.name}`,
        existingCompanyId: existente.id,
      });
    }
  }

  /**
   * Fase 15 (doc 12 §3): a consulta por CNPJ ANTES do insert serve só ao NOME da empresa
   * (razão social como fallback; `tryEnrich` nunca lança, fonte fora do ar não bloqueia a
   * criação). CRM-L11b: o REGISTRO do enriquecimento (execução + campos + colunas) é feito
   * DEPOIS do insert, fora da transação, pelo mesmo serviço do "Enriquecer agora"
   * (`EnrichmentService.enrichAutomatically`) — reaproveitando este cartão, sem 2ª consulta.
   */
  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateCompanyDto) {
    const enrichment = await this.cnpjEnrichment.tryEnrich(
      dto.taxId ?? undefined,
      tenantContext.organizationId,
    );
    /**
     * Fase 4 do doc 19, entregável 4 — **razão social é o nome; fantasia é o apelido**. O
     * `dto.name` continua vencendo quando quem cadastra escreveu um nome: sobrescrever o que
     * a pessoa acabou de digitar seria pior do que não preencher. O que muda é o fallback —
     * antes não havia nenhum, e uma empresa criada só com CNPJ nascia com o nome vazio.
     */
    const doCartao = enrichment ? companyNameFrom(enrichment) : { name: null, tradeName: null };
    const created = await withTenant(this.db, tenantContext, async (trx) => {
      if (dto.economicGroupId) {
        await this.assertEconomicGroupAssignable(trx, dto.economicGroupId, viewerEmail);
      }
      if (dto.ownerUserId) await assertOwnerAssignable(trx, dto.ownerUserId);
      // CRM-B: quem só enxerga o próprio registro não pode criar uma conta que some da sua
      // própria lista — sem responsável informado, o responsável é quem criou.
      const creatorScope = await resolveOwnRowsViewer(trx, viewerEmail);
      const defaultOwnerUserId =
        creatorScope && isOwnRowsProfile(creatorScope) ? creatorScope.userId : null;

      /**
       * U-CRMA-21 (QA F2, 08/11/2026, CMCRM-023): tax_id normalizado contra o que já existe
       * NESTE tenant (RLS de `withTenant` já restringe a query, mesma convenção de
       * `companyDedupCandidates` abaixo) — sem isto, duas linhas com o MESMO CNPJ nasciam sem
       * aviso nenhum, e só a tela Duplicatas (heurística separada) encontrava o par depois.
       * `regexp_replace` é a MESMA normalização que `DedupService.companyDedupCandidates` usa
       * para achar "cnpj_igual" — comparar com índice/normalização diferente teria achado um
       * par aqui e outro par ali.
       */
      await this.assertTaxIdFree(trx, dto.taxId, viewerEmail);

      const inserted = await trx
        .insertInto("companies")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name.trim().length > 0 ? dto.name : (doCartao.name ?? dto.name),
          trade_name: dto.tradeName ?? doCartao.tradeName,
          cnpj_root: cnpjRoot(dto.taxId ?? ""),
          legal_name: dto.legalName ?? null,
          tax_id: normalizarTaxIdVazio(dto.taxId) ?? null,
          domain: dto.domain ?? null,
          sector: dto.sector ?? "",
          segment: dto.segment ?? null,
          type: dto.type ?? "prospect",
          owner_user_id: dto.ownerUserId ?? defaultOwnerUserId,
          relationship_status: dto.relationshipStatus ?? "",
          potential: dto.potential ?? null,
          last_interaction_at: dto.lastInteractionAt ?? null,
          last_interaction_summary: dto.lastInteractionSummary ?? null,
          next_action: dto.nextAction ?? null,
          origin: dto.origin ?? null,
          tags: dto.tags ?? [],
          economic_group_id: dto.economicGroupId ?? null,
          is_strategic: dto.isStrategic ?? false,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await setManyCustomFieldsOnCreate(
        trx,
        tenantContext.organizationId,
        "company",
        inserted.id,
        dto.customFields,
      );

      const nativeFields = await this.readAutomationNativeFields(trx, inserted.id);
      const snapshot = await buildAutomationSnapshot(trx, "company", inserted.id, nativeFields);
      await enqueueAutomationRuns(trx, tenantContext.organizationId, {
        entityType: "company",
        entityId: inserted.id,
        triggerType: "registro_criado",
        snapshot,
        dedupeToken: inserted.id,
        triggerEvent: "company.created",
      });

      return this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow();
    });

    // CRM-L11b: enriquecimento automático pelo caminho único. Sem CNPJ válido não há o que fazer.
    let criada = created;
    if (created.taxId && isValidCnpj(normalizeCnpj(created.taxId))) {
      await this.enrichment.enrichAutomatically(tenantContext, created.id, "criacao", enrichment);
      criada = await withTenant(this.db, tenantContext, (trx) =>
        this.selectDetail(trx, created.id).executeTakeFirstOrThrow(),
      );
    }

    if (dto.isStrategic === true) {
      await this.triggerAccountIntelligence(tenantContext, viewerEmail, {
        id: created.id,
        taxId: created.taxId,
        domain: created.domain,
        name: created.name ?? "",
      });
    }

    return criada;
  }

  /**
   * `viewerEmail` opcional (doc 12 §3 Fase 16): só quem chama via HTTP autenticado
   * (`CompaniesController`) precisa disparar o gatilho automático de inteligência de conta;
   * chamadores internos sem contexto de viewer real (ex. `EconomicGroupsService.linkCompany`,
   * que nunca muda `isStrategic`) seguem funcionando sem passar o parâmetro.
   */
  async update(
    tenantContext: TenantContext,
    id: string,
    dto: UpdateCompanyDto,
    viewerEmail?: string,
    options?: { onlyIfUnowned?: boolean },
  ) {
    /**
     * Trocar ou limpar o responsável de uma conta que JÁ tem responsável exige
     * `companies.owner.reassign`. `hasCapability` abre o próprio `withTenant`, então a consulta
     * vem ANTES da transação abaixo (aninhar tomaria uma segunda conexão do pool dentro de
     * uma transação aberta). O resultado só é usado se, DENTRO da transação, o dono atual
     * (lido com trava) existir e o pedido de fato mudá-lo. Sem `viewerEmail` (chamador interno)
     * a resposta é "não pode": fail-closed, igual ao resto de `capability.ts`.
     */
    /**
     * CRM-CNPJ: CNPJ vazio na edição APAGA o campo (`null`), nunca "não informado". A tela manda
     * `""`/`null` quando o usuário esvazia o campo; gravar `""` deixava `tax_id` não nulo (e a
     * ficha continuava mostrando um valor). `undefined` = campo ausente = não mexe.
     */
    const taxIdAtualizado = normalizarTaxIdVazio(dto.taxId);
    const canReassign =
      dto.ownerUserId !== undefined && viewerEmail
        ? await hasCapability(this.db, tenantContext, viewerEmail, "companies.owner.reassign")
        : false;
    let cnpjTrocadoPara: string | null = null;
    const result = await withTenant(this.db, tenantContext, async (trx) => {
      /**
       * `.forUpdate()` só quando `dto.archived` está em jogo (ressalva da revisão de
       * segurança independente sobre a Fase 3, doc 10 §6 item 4): travar a linha da empresa
       * fecha a corrida entre este arquivamento e `OpportunitiesService.assertCompanyInOrg`
       * (que também trava a mesma linha antes de criar/realocar oportunidade) — sem a trava
       * dos dois lados, cada transação lê o estado da outra antes do commit (MVCC) e as duas
       * confirmam, deixando a empresa arquivada com oportunidade aberta de novo. Edição comum
       * (nome, setor, etc.) não paga esse lock.
       */
      let existingBuilder = trx
        .selectFrom("companies")
        .select([
          "id",
          "is_strategic as isStrategic",
          "archived_at as archivedAt",
          "owner_user_id as ownerUserId",
          "tax_id as taxId",
          "economic_group_id as economicGroupId",
        ])
        .where("id", "=", id);
      // CRM-B (A-NEW-03): escrever só na conta que é sua. A adoção da fila sem dono
      // (`onlyIfUnowned`) é o único caminho que atravessa o recorte, e só enxerga conta sem dono.
      if (viewerEmail && !options?.onlyIfUnowned) {
        const ownerScope = await resolveOwnerRowCondition(trx, viewerEmail, "companies");
        if (ownerScope) existingBuilder = existingBuilder.where(ownerScope);
      }
      /**
       * Trocar o dono também trava a linha: a decisão "tem dono / não tem" e a escrita precisam
       * enxergar o MESMO dono — sem o `FOR UPDATE`, dois pedidos simultâneos leriam "sem dono"
       * e o segundo sobrescreveria o primeiro sem a checagem de `reassign`.
       */
      if (dto.archived !== undefined || dto.ownerUserId !== undefined) {
        existingBuilder = existingBuilder.forUpdate();
      }
      const existing = await existingBuilder.executeTakeFirst();
      if (!existing) throw new NotFoundException("empresa não encontrada");
      if (options?.onlyIfUnowned && (existing.ownerUserId !== null || existing.archivedAt)) {
        throw new ConflictException(
          existing.archivedAt
            ? "empresa arquivada não está na fila de contas sem responsável"
            : "esta empresa já tem responsável",
        );
      }
      const ownerChanges =
        dto.ownerUserId !== undefined && dto.ownerUserId !== existing.ownerUserId;
      if (ownerChanges) {
        if (existing.ownerUserId !== null && !canReassign) {
          throw new ForbiddenException(
            "sem permissão para trocar o responsável de uma conta que já tem responsável",
          );
        }
        if (dto.ownerUserId) await assertOwnerAssignable(trx, dto.ownerUserId);
      }
      const beforeNativeFields = await this.readAutomationNativeFields(trx, id);
      // Só o vínculo NOVO passa pela trava: regravar o grupo em que a empresa já está não muda nada.
      if (dto.economicGroupId && dto.economicGroupId !== existing.economicGroupId) {
        await this.assertEconomicGroupAssignable(trx, dto.economicGroupId, viewerEmail);
      }
      // A-C-01: mesmo CNPJ de outra empresa da organização é 409 (a própria empresa fica de fora).
      if (taxIdAtualizado) await this.assertTaxIdFree(trx, taxIdAtualizado, viewerEmail, id);

      /**
       * D-ARQUIVAR (decisão do dono, 09/11/2026): arquivar empresa com oportunidade ABERTA é
       * RECUSADO — 409 com a lista dos vínculos abertos (nunca cascata, nunca bloqueio
       * silencioso). Desarquivar é restrito ao Administrador da Organização
       * (`assertOrgAdminForUnarchive`, `permissions/archive.ts`) — o `BusinessWriteGuard` do
       * controller só garante que quem chega aqui pode EDITAR, não que pode desarquivar.
       */
      if (dto.archived === true && !existing.archivedAt) {
        const openOpportunities = await trx
          .selectFrom("opportunities")
          .select(["id", "name"])
          .where("company_id", "=", id)
          .where("status", "=", "aberta")
          .where("deleted_at", "is", null)
          .execute();
        if (openOpportunities.length > 0) {
          throw new ConflictException({
            message: "empresa tem oportunidade aberta — arquive ou feche antes de arquivar",
            openOpportunities,
          });
        }
      } else if (dto.archived === false && existing.archivedAt) {
        await assertOrgAdminForUnarchive(trx, viewerEmail);
      }

      const updatedRows = await trx
        .updateTable("companies")
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
          ...(dto.legalName !== undefined ? { legal_name: dto.legalName } : {}),
          ...(taxIdAtualizado !== undefined
            ? {
                tax_id: taxIdAtualizado,
                /**
                 * A raiz é derivada do CNPJ: deixá-la para trás faria a empresa continuar
                 * sendo reconhecida como filial de um grupo que ela não pertence mais.
                 */
                cnpj_root: cnpjRoot(taxIdAtualizado ?? ""),
              }
            : {}),
          ...(dto.tradeName !== undefined ? { trade_name: dto.tradeName } : {}),
          ...(dto.domain !== undefined ? { domain: dto.domain } : {}),
          ...(dto.sector !== undefined ? { sector: dto.sector } : {}),
          ...(dto.segment !== undefined ? { segment: dto.segment } : {}),
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(dto.ownerUserId !== undefined ? { owner_user_id: dto.ownerUserId } : {}),
          ...(dto.relationshipStatus !== undefined
            ? { relationship_status: dto.relationshipStatus }
            : {}),
          ...(dto.potential !== undefined ? { potential: dto.potential } : {}),
          ...(dto.lastInteractionAt !== undefined
            ? { last_interaction_at: dto.lastInteractionAt }
            : {}),
          ...(dto.lastInteractionSummary !== undefined
            ? { last_interaction_summary: dto.lastInteractionSummary }
            : {}),
          ...(dto.nextAction !== undefined ? { next_action: dto.nextAction } : {}),
          ...(dto.origin !== undefined ? { origin: dto.origin } : {}),
          ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
          ...(dto.economicGroupId !== undefined ? { economic_group_id: dto.economicGroupId } : {}),
          ...(dto.isStrategic !== undefined ? { is_strategic: dto.isStrategic } : {}),
        })
        .where("id", "=", id)
        .$if(Boolean(options?.onlyIfUnowned), (qb) => qb.where("owner_user_id", "is", null))
        .executeTakeFirst();
      if (options?.onlyIfUnowned && Number(updatedRows?.numUpdatedRows ?? 0) === 0) {
        throw new ConflictException("esta empresa já tem responsável");
      }
      // R4-9G: a conta ganhou responsável; os sócios sem dono dela acompanham.
      if (dto.ownerUserId) await sociosAcompanhamAConta(trx, id);

      // CRM-L4: o enriquecimento descreve UM CNPJ. Apagar ou trocar o CNPJ tira o que veio dele.
      if (
        taxIdAtualizado !== undefined &&
        normalizeCnpj(taxIdAtualizado ?? "") !== normalizeCnpj(existing.taxId ?? "")
      ) {
        await this.limparEnriquecimentoDoCnpj(trx, id, {
          legalName: dto.legalName !== undefined,
          tradeName: dto.tradeName !== undefined,
        });
        // CRM-L10: TROCAR (não apagar) o CNPJ enriquece o novo, como na criação — abaixo, fora da transação.
        if (taxIdAtualizado) cnpjTrocadoPara = taxIdAtualizado;
      }

      await this.triggerFieldChangeAutomation(
        trx,
        tenantContext.organizationId,
        id,
        beforeNativeFields,
      );

      const updated = await this.selectDetail(trx, id).executeTakeFirstOrThrow();
      return { updated, becameStrategic: dto.isStrategic === true && !existing.isStrategic };
    });

    if (cnpjTrocadoPara) {
      const enriquecida = await this.enriquecerAposTrocaDeCnpj(tenantContext, id);
      if (enriquecida) {
        result.updated = await withTenant(this.db, tenantContext, (trx) =>
          this.selectDetail(trx, id).executeTakeFirstOrThrow(),
        );
      }
    }

    /**
     * Fase 4 do doc 14 (escopo 2, regra dura): **campo editado à mão nunca é sobrescrito por
     * enriquecimento**. O formulário de empresa edita `legalName`, que também é um campo
     * enriquecido — sem isto, corrigir a razão social aqui e re-enriquecer depois devolveria o
     * valor da fonte, silenciosamente.
     *
     * A marcação acontece **fora** da transação acima de propósito: `markCompanyFieldsManual`
     * abre o próprio `withTenant`, e aninhar transações do Kysely no mesmo pool é como se
     * criam deadlocks difíceis de reproduzir. A janela entre as duas é irrelevante aqui (o
     * enriquecimento é disparado por gente ou por um job de dias, não por milissegundos).
     */
    const enrichedEdits = Object.fromEntries(
      Object.entries({ legalName: dto.legalName }).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(enrichedEdits).length > 0) {
      /**
       * **Baixo B5 da revisão de segurança da Fase 4.** A marcação roda fora da transação acima
       * (aninhar `withTenant` no mesmo pool é como se criam deadlocks difíceis de reproduzir), e
       * a versão anterior não tratava a falha: se lançasse, a razão social já estaria gravada e
       * **desprotegida** — o próximo enriquecimento a sobrescreveria, violando a regra dura do
       * escopo 2 — e o usuário receberia um 500 depois de a edição ter sido aceita.
       *
       * O `update` em si não é desfeito: ele é o que o usuário pediu e já está commitado.
       * Falhar aqui é perder a PROTEÇÃO, não o dado, e isso vira erro de log com o id da empresa
       * e o campo, para ser refeito por quem operar (`PATCH /companies/:id/enrichment/field`).
       */
      try {
        await this.enrichment.markCompanyFieldsManual(tenantContext, id, enrichedEdits);
      } catch (err) {
        this.logger.error(
          `empresa ${id}: a edição foi gravada mas NÃO ficou protegida contra enriquecimento ` +
            `(campos ${Object.keys(enrichedEdits).join(", ")}) — o próximo enriquecimento pode ` +
            `sobrescrevê-la: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (result.becameStrategic && viewerEmail) {
      await this.triggerAccountIntelligence(tenantContext, viewerEmail, {
        id: result.updated.id,
        taxId: result.updated.taxId,
        domain: result.updated.domain,
        name: result.updated.name ?? "",
      });
    }

    return result.updated;
  }

  /**
   * CRM-L10 (HML70) + CRM-L11b: empresa com CNPJ é enriquecida sozinha, também quando o CNPJ é
   * TROCADO na edição. Pelo MESMO caminho do "Enriquecer agora" (`enrichAutomatically`, gatilho
   * `troca_cnpj`): cria a execução e grava `company_enrichment_fields` do CNPJ novo (os do antigo
   * já saíram em `limparEnriquecimentoDoCnpj`). FORA da transação do `update` (a chamada é de
   * rede), nunca lança — fonte fora do ar não bloqueia o salvamento. O que a pessoa digitou
   * (`is_manual`, razão social, fantasia) não é sobrescrito. Devolve `true` se gravou campos.
   */
  private async enriquecerAposTrocaDeCnpj(
    tenantContext: TenantContext,
    companyId: string,
  ): Promise<boolean> {
    const run = await this.enrichment.enrichAutomatically(tenantContext, companyId, "troca_cnpj");
    return run !== null && run.fieldsWritten > 0;
  }

  /**
   * CRM-L4: o enriquecimento (BrasilAPI/Econodata) descreve o estabelecimento daquele CNPJ —
   * quadro de sócios, razão social, CNAE, endereço. Quando o CNPJ é apagado ou trocado, esse
   * material deixa de descrever a empresa e SAI (corte, nunca borrão: o dado público com nome
   * de pessoa não fica mascarado, some). O que a pessoa digitou (`is_manual`) fica, inclusive a
   * coluna espelho dele. Não mexe em gatilho nem em trilha: as escritas abaixo passam pelos
   * mesmos gatilhos de auditoria de qualquer UPDATE/DELETE (0154).
   *
   * `legal_name`/`trade_name` só saem quando existe proveniência de fonte para eles: na criação
   * pelo formulário o texto digitado e o do cartão são indistinguíveis, e apagar o que a pessoa
   * escreveu seria pior do que manter.
   */
  private async limparEnriquecimentoDoCnpj(
    trx: Transaction<Database>,
    companyId: string,
    /** Campos que ESTA MESMA edição está gravando: o que a pessoa acabou de digitar não sai. */
    digitados: { legalName: boolean; tradeName: boolean },
  ) {
    const linhas = await trx
      .selectFrom("company_enrichment_fields")
      .select(["field_key as key", "is_manual as manual"])
      .where("company_id", "=", companyId)
      .execute();
    const manuais = new Set(linhas.filter((l) => l.manual).map((l) => l.key));
    const daFonte = new Set(linhas.filter((l) => !l.manual).map((l) => l.key));
    const limpar: Record<string, unknown> = {
      enrichment_source: null,
      enrichment_sources: [],
      enriched_at: null,
    };
    for (const [campo, coluna] of Object.entries(FIELD_TO_COMPANY_COLUMN)) {
      // `headcountMin`/`headcountMax` (e o par do faturamento) seguem o campo de faixa.
      const base = campo.replace(/(Min|Max)$/, "");
      if (campo === "legalName" || manuais.has(campo) || manuais.has(base)) continue;
      limpar[coluna] = null;
    }
    if (!manuais.has("address")) limpar.address = null;
    if (!manuais.has("cnaeSecondary")) limpar.cnae_secondary = JSON.stringify([]);
    if (!manuais.has("partners")) limpar.partners = JSON.stringify([]);
    if (daFonte.has("legalName") && !manuais.has("legalName") && !digitados.legalName)
      limpar.legal_name = null;
    if (daFonte.has("tradeName") && !manuais.has("tradeName") && !digitados.tradeName)
      limpar.trade_name = null;
    await trx
      .updateTable("companies")
      .set(limpar as never)
      .where("id", "=", companyId)
      .execute();
    await trx
      .deleteFrom("company_enrichment_fields")
      .where("company_id", "=", companyId)
      .where("is_manual", "=", false)
      .execute();
    // Sugestão pendente da fonte, vinda do CNPJ antigo, não vale mais para o campo digitado.
    await trx
      .updateTable("company_enrichment_fields")
      .set({ suggested_value: null, suggested_source: null, suggested_at: null })
      .where("company_id", "=", companyId)
      .execute();
    // CRM-L5: sócios que viraram pessoa candidata saem junto, se nunca foram usados.
    await removerSociosCandidatosNaoUsados(trx, companyId);
  }

  /**
   * Atribuição pelo card "Contas sem responsável" do Meu Dia (`PATCH /companies/sem-dono/:id/dono`).
   *
   * Não é um UPDATE solto: passa por `update()` — o MESMO caminho da edição da conta — para que a
   * automação "campo alterado" e a auditoria (`audit_companies`) disparem exatamente igual.
   * Quem pode: `companies.owner.queue` (a fila) além do `business.write` do guard da rota. A
   * corrida entre duas pessoas atribuindo é resolvida pelo `WHERE owner_user_id IS NULL` do
   * UPDATE: quem chega depois altera zero linhas e recebe 409.
   */
  async assignUnowned(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    ownerUserId: string,
  ) {
    const canQueue = await hasCapability(
      this.db,
      tenantContext,
      viewerEmail,
      "companies.owner.queue",
    );
    if (!canQueue) {
      throw new ForbiddenException("sem permissão para atender a fila de contas sem responsável");
    }
    return this.update(tenantContext, id, { ownerUserId }, viewerEmail, { onlyIfUnowned: true });
  }

  /**
   * Import real de CSV (`nome,segmento,cnpj,setor,domínio`, cabeçalho obrigatório) — nunca
   * uma barra de progresso fabricada (o protótipo simulava "640 de 1.100 linhas
   * processadas" sem nenhum arquivo real por trás). Processamento síncrono (não Temporal):
   * volume de uma lista de import de vendedor (centenas de linhas, doc 10 §3) roda em
   * menos de 1s — Temporal (doc 10 §2 item 6) é para jobs longos de verdade (sync de
   * e-mail, transcrição), não para isto; revisitar se o volume real justificar no futuro.
   */
  /**
   * Fase 4 do doc 19 — análise real de um CNPJ digitado ou lido do cartão, ANTES de criar
   * qualquer coisa. Só dado público (D04: nenhuma consulta paga da Econodata acontece aqui).
   *
   * A leitura das empresas já cadastradas fica neste serviço porque `companies` é dele
   * (doc 10 §2 item 3) — as regras em si são puras e vivem em `economic-link.ts`, para que
   * cada uma possa ser provada isoladamente.
   */
  async analyzeCnpj(
    tenantContext: TenantContext,
    viewerEmail: string,
    rawCnpj: string,
  ): Promise<CompanyCnpjAnalysis> {
    // `lookup` (e não `tryEnrich`) de propósito: aqui a pessoa está esperando uma resposta,
    // então dígito inválido e CNPJ inexistente precisam VIRAR ERRO, não silêncio.
    const enrichment = await this.cnpjEnrichment.lookup(rawCnpj, tenantContext.organizationId);

    /**
     * ⚠ Varre as empresas do tenant inteiro, e isso é deliberado com prazo: a regra da raiz
     * igual usaria índice (`companies_org_cnpj_root_idx`), mas a de sócio pessoa física em
     * comum precisa comparar o documento mascarado contra o quadro de sócios de TODAS as
     * outras — não há como filtrar isso no banco sem um índice sobre o conteúdo do `jsonb`.
     * Medido hoje: 307 empresas com CNPJ na instalação, colunas restritas ao que as regras
     * leem. Quando a base crescer, o caminho é um índice GIN sobre `partners` ou uma tabela
     * de sócios normalizada — não é hora de pagar por isso com este volume.
     */
    const { rows, legiveis } = await withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("companies")
        .select([
          "id",
          "name",
          "tax_id as taxId",
          "cnpj_root as cnpjRoot",
          "economic_group_id as economicGroupId",
          "partners",
        ])
        // CRM-L4: empresa arquivada saiu de circulação — não entra em vínculo sugerido.
        .where("archived_at", "is", null)
        .execute();
      const ids = rows.map((row) => row.id);
      return { rows, legiveis: await this.idsLegiveis(trx, viewerEmail, ids) };
    });
    const existingCompanies: ExistingCompanySummary[] = rows.map((row) => ({
      id: row.id,
      name: row.name,
      taxId: row.taxId,
      cnpjRoot: row.cnpjRoot,
      economicGroupId: row.economicGroupId,
      partnerDocuments: ((row.partners ?? []) as CnpjPartner[])
        .filter((partner) => partner.kind === "pessoa-fisica")
        .map((partner) => partner.document ?? "")
        .filter((document) => document.length > 0),
    }));

    /**
     * Carteira: nome, id e contagem só de empresa que a pessoa lê. Se a única de mesma raiz
     * está fora, resta o aviso sem dado nenhum dela.
     */
    const alcance = legiveis
      ? existingCompanies.filter((company) => legiveis.has(company.id))
      : existingCompanies;
    const analisar = (empresas: ExistingCompanySummary[]) =>
      analyzeEconomicLink({
        cnpj: enrichment.cnpj,
        partners: enrichment.partners,
        existingCompanies: empresas,
      });
    let analysis = analisar(alcance);
    if (
      legiveis &&
      analysis.verdict !== "mesma-empresa" &&
      analisar(existingCompanies).verdict === "mesma-empresa"
    ) {
      analysis = {
        ...analysis,
        verdict: "mesma-empresa",
        explanation: RAIZ_FORA_DA_CARTEIRA,
        holding: null,
        personSuggestions: [],
      };
    }

    if (!analysis.holding) return { ...analysis, enrichment, holding: null };

    /**
     * O QSA entrega a raiz, não o nome da holding — e "criar o grupo 46294688" não diz nada
     * a ninguém. A consulta da matriz é a mesma BrasilAPI gratuita; se ela falhar, o vínculo
     * continua válido e o grupo nasce sem o nome resolvido, em vez de o fluxo inteiro cair.
     */
    const holdingEnrichment = await this.cnpjEnrichment.tryEnrich(
      analysis.holding.cnpjMatriz,
      tenantContext.organizationId,
    );
    const raizDaHolding = analysis.holding.partnerRoot;
    const existingHolding = alcance.find((company) => company.cnpjRoot === raizDaHolding);
    return {
      ...analysis,
      enrichment,
      holding: {
        ...analysis.holding,
        legalName: holdingEnrichment?.legalName ?? null,
        registrationStatus: holdingEnrichment?.registrationStatus ?? null,
        existingCompanyId: existingHolding?.id ?? null,
      },
    };
  }

  /** Empresa deste tenant com a raiz informada, se houver — usada para não duplicar a holding. */
  async findByCnpjRoot(tenantContext: TenantContext, root: string) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("companies")
        .select(["id", "name", "economic_group_id as economicGroupId"])
        .where("cnpj_root", "=", root)
        .orderBy("created_at", "asc")
        .executeTakeFirst(),
    );
  }

  /**
   * U-CRMB-13 (QA F2, 08/11/2026, CMCRM-032): `options.dryRun` só valida e devolve a prévia
   * (linha a linha, válido/inválido) SEM gravar nada — o dialogo chama com `dryRun: true` no
   * drop do arquivo e só grava de verdade (`dryRun: false`, o padrão) quando a pessoa confirma
   * a prévia. O formato de retorno é o MESMO nos dois modos de propósito: o dialogo reusa o
   * mesmo componente de resultado para prévia e confirmação.
   */
  async importCsv(
    tenantContext: TenantContext,
    csvContent: string,
    options: { dryRun?: boolean; viewerEmail?: string } = {},
  ): Promise<ImportResult> {
    const lines = csvContent.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length === 0) throw new BadRequestException("arquivo CSV vazio");

    const header = lines[0]!.split(",").map((column) => column.trim().toLowerCase());
    const nameIdx = header.indexOf("nome");
    if (nameIdx === -1)
      throw new BadRequestException("CSV precisa de uma coluna 'nome' no cabeçalho");
    const segmentIdx = header.indexOf("segmento");
    const taxIdIdx = header.indexOf("cnpj");
    const sectorIdx = header.indexOf("setor");
    const domainIdx = header.indexOf("dominio");
    /**
     * U-CRMB-22 onda 1 (D-CAMPOS-CRM, dono 09/11/2026) — colunas `custom:<key>` do
     * cabeçalho aceitam o campo personalizado já configurado para 'company'. Sem relação
     * com relatório/exportação (fora desta onda, decisão do dono) — só o import.
     */
    const customColumns = header
      .map((column, index) => ({ column, index }))
      .filter(({ column }) => column.startsWith("custom:"))
      .map(({ column, index }) => ({ key: column.slice("custom:".length), index }));

    const dataLines = lines.slice(1);
    if (dataLines.length > IMPORT_MAX_ROWS_PER_FILE) {
      throw new BadRequestException(
        `import excede o limite de ${IMPORT_MAX_ROWS_PER_FILE} linhas por arquivo (recebido: ${dataLines.length})`,
      );
    }

    const rows: ImportRow[] = [];
    const skipped: { row: number; reason: string; existingCompanyId?: string }[] = [];
    dataLines.forEach((line, index) => {
      const columns = line.split(",").map((value) => value.trim());
      const name = columns[nameIdx];
      if (!name) {
        skipped.push({ row: index + 2, reason: "coluna 'nome' vazia" });
        return;
      }
      const taxId = taxIdIdx >= 0 ? columns[taxIdIdx] || undefined : undefined;
      /**
       * CMCRM-032: nenhum ponto do caminho validava o CNPJ — o dígito verificador (o MESMO
       * `isValidCnpj` que `CreateCompanyDto` já aplica no cadastro manual, CMCRM-022/U-CRMA-20)
       * só existia no formulário. Uma linha com CNPJ obviamente inválido entrava calada.
       */
      if (taxId && !isValidCnpj(taxId)) {
        skipped.push({ row: index + 2, reason: `CNPJ inválido (dígito verificador): ${taxId}` });
        return;
      }
      const customValues: Record<string, string> = {};
      for (const { key, index: columnIndex } of customColumns) {
        const raw = columns[columnIndex];
        if (raw) customValues[key] = raw;
      }
      rows.push({
        name,
        segment: segmentIdx >= 0 ? columns[segmentIdx] || undefined : undefined,
        taxId,
        sector: sectorIdx >= 0 ? columns[sectorIdx] || undefined : undefined,
        domain: domainIdx >= 0 ? columns[domainIdx] || undefined : undefined,
        rowNumber: index + 2,
        customValues,
      });
    });

    /**
     * U-CRMB-13 — achado novo (QA F2, 08/11/2026): o import de CSV gravava sem conferir CNPJ
     * duplicado — nem contra o que já existe NA ORGANIZAÇÃO, nem entre duas linhas do MESMO
     * arquivo. A regra e a normalização (`normalizeCnpj`) são as MESMAS de U-CRMA-21
     * (CMCRM-023, cadastro manual), para achar o mesmo par nos dois caminhos. Roda em dryRun
     * também: a prévia precisa mostrar a linha como inválida, com o id da empresa existente,
     * antes de qualquer confirmação.
     */
    const seenInFile = new Map<string, number>();
    const afterFileDedup: ImportRow[] = [];
    for (const row of rows) {
      const normalized = row.taxId ? normalizeCnpj(row.taxId) : "";
      if (normalized) {
        const firstRowNumber = seenInFile.get(normalized);
        if (firstRowNumber !== undefined) {
          skipped.push({
            row: row.rowNumber,
            reason: `CNPJ duplicado no próprio arquivo (já aparece na linha ${firstRowNumber})`,
          });
          continue;
        }
        seenInFile.set(normalized, row.rowNumber);
      }
      afterFileDedup.push(row);
    }

    const normalizedTaxIds = [
      ...new Set(
        afterFileDedup.map((row) => (row.taxId ? normalizeCnpj(row.taxId) : "")).filter(Boolean),
      ),
    ];
    const existingByTaxId = new Map<string, { id: string; name: string }>();
    if (normalizedTaxIds.length > 0) {
      const existing = await withTenant(this.db, tenantContext, (trx) =>
        sql<{ id: string; name: string; normalized_tax_id: string }>`
          select id, name, regexp_replace(tax_id, '\\D', '', 'g') as normalized_tax_id
          from companies
          where tax_id is not null
            and regexp_replace(tax_id, '\\D', '', 'g') in (${sql.join(normalizedTaxIds)})
        `.execute(trx),
      );
      for (const found of existing.rows) {
        existingByTaxId.set(found.normalized_tax_id, { id: found.id, name: found.name });
      }
    }

    // Sem `viewerEmail` é chamada interna.
    const quem = options.viewerEmail;
    const legiveis = quem
      ? await withTenant(this.db, tenantContext, (trx) =>
          this.idsLegiveis(
            trx,
            quem,
            [...existingByTaxId.values()].map((found) => found.id),
          ),
        )
      : null;

    const finalRows: ImportRow[] = [];
    for (const row of afterFileDedup) {
      const normalized = row.taxId ? normalizeCnpj(row.taxId) : "";
      const existingCompany = normalized ? existingByTaxId.get(normalized) : undefined;
      if (existingCompany) {
        if (legiveis && !legiveis.has(existingCompany.id)) {
          skipped.push({ row: row.rowNumber, reason: CNPJ_FORA_DA_CARTEIRA });
          continue;
        }
        skipped.push({
          row: row.rowNumber,
          reason: `já existe uma empresa com este CNPJ cadastrada nesta organização: ${existingCompany.name}`,
          existingCompanyId: existingCompany.id,
        });
        continue;
      }
      finalRows.push(row);
    }

    if (finalRows.length === 0 || options.dryRun) {
      return { imported: finalRows.length, skipped, customFieldWarnings: [] };
    }

    const customFieldWarnings: { row: number; key: string; reason: string }[] = [];
    await withTenant(this.db, tenantContext, async (trx) => {
      // CRM-B: quem só enxerga o próprio registro importa contas que continuam visíveis a ele.
      const importer = options.viewerEmail
        ? await resolveOwnRowsViewer(trx, options.viewerEmail)
        : null;
      const importOwnerUserId = importer && isOwnRowsProfile(importer) ? importer.userId : null;
      /**
       * `.returning(["id"])` preserva a ordem de `finalRows.map(...)`: um único `INSERT ...
       * VALUES` sem `ON CONFLICT` devolve as linhas na mesma ordem dos valores enviados
       * (comportamento documentado do Postgres) — é por isso que dá para re-zipar com
       * `finalRows[index]` abaixo sem reconsultar por CNPJ/nome.
       */
      const inserted = await trx
        .insertInto("companies")
        .values(
          finalRows.map((row) => ({
            organization_id: tenantContext.organizationId,
            name: row.name,
            segment: row.segment ?? null,
            tax_id: row.taxId ?? null,
            sector: row.sector ?? "",
            domain: row.domain ?? null,
            type: "prospect",
            relationship_status: "Importado",
            origin: "import-csv",
            owner_user_id: importOwnerUserId,
          })),
        )
        .returning(["id"])
        .execute();

      for (let index = 0; index < finalRows.length; index++) {
        const row = finalRows[index]!;
        if (Object.keys(row.customValues).length === 0) continue;
        const { errors } = await this.customFieldValues.setManyFromImport(
          trx,
          tenantContext.organizationId,
          "company",
          inserted[index]!.id,
          row.customValues,
        );
        for (const error of errors) {
          customFieldWarnings.push({ row: row.rowNumber, key: error.key, reason: error.reason });
        }
      }
    });

    return { imported: finalRows.length, skipped, customFieldWarnings };
  }
}
