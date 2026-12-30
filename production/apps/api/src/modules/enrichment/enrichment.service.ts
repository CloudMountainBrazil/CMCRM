import { redactText } from "integrations-security";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { resolveCompanyReadCondition, resolveOwnerRowCondition } from "../permissions/row-scope.js";
import { isValidCnpj, normalizeCnpj } from "../cnpj-enrichment/cnpj.util.js";
import { CnpjEnrichmentService } from "../cnpj-enrichment/cnpj-enrichment.service.js";
import { companyNameFrom } from "../cnpj-enrichment/economic-link.js";
import { CnpjLookupUnavailableError } from "../cnpj-enrichment/data-proxy.client.js";
import type {
  CnpjEnrichmentResult,
  CnpjPartner,
} from "../cnpj-enrichment/cnpj-enrichment.types.js";
import { decryptSecret } from "integrations-security";
import { inserirEvento } from "../audit/audit-event.service.js";
import { PeopleService } from "../people/people.service.js";
import {
  ECONODATA_DEFAULT_BUCKETS,
  EconodataInsufficientBalanceError,
  EconodataNotConfiguredError,
  estimateSearch,
  fetchBalance,
  estimatePeoplePage,
  fetchPeoplePage,
  searchCompany,
  type EconodataBucket,
} from "./econodata.client.js";
import {
  FIELD_TO_COMPANY_COLUMN,
  FIELD_TO_COMPANY_JSON_COLUMN,
  fieldsFromBrasilApi,
  fieldsFromEconodata,
  isIrregularRegistration,
  normalizeEconodataPerson,
  type EnrichedField,
} from "./enrichment-fields.js";

/** Chave da entrada Econodata no catálogo de integrações (D05 — credencial POR ORGANIZAÇÃO). */
export const ECONODATA_INTEGRATION_KEY = "econodata";
/**
 * Versão do texto do aviso mostrado em `DecisionMakersCard.tsx` (web), gravada na trilha com o
 * aceite. Mudou o texto, mude a data aqui: `aviso-decisores-versao.spec.ts` cobra.
 */
export const DECISION_MAKERS_NOTICE_VERSION = "2026-12-22";

/**
 * Cap de itens por lista pedido à Econodata. A API corta **antes** de cobrar, então este número
 * é o principal controle de custo da chamada (§5.0.1 do guia oficial).
 *
 * **5 é o default da própria Econodata, e foi mantido de propósito** depois de uma medição real
 * (12/08/2026): a regra de "re-acesso grátis por 24h" vale para o volume **já entregue** — pedir
 * mais itens do que a última consulta trouxe cobra a diferença (medido: subir de 5 para 10 itens
 * na mesma empresa custou 2.300 tokens; repetir com 5 custou `X-Tokens-Charged: 0`). Um cap maior
 * que o default transforma todo re-enriquecimento numa cobrança nova, que é exatamente o que a
 * cota do escopo 3 existe para evitar. Para o conjunto completo há a paginação explícita, que é
 * uma escolha consciente do usuário.
 */
const ITEM_LIMIT = 5;

/** Páginas do organograma que uma execução puxa no máximo — teto duro contra laço caro. */
const MAX_PEOPLE_PAGES = 5;
const PEOPLE_PAGE_SIZE = 50;

/**
 * `criacao` = empresa nova com CNPJ (tela e integração F3); `troca_cnpj` = CNPJ trocado na edição
 * (CRM-L11b). Os dois são AUTOMÁTICOS: só a fonte gratuita (Receita via data-proxy), nunca a
 * Econodata paga (D07).
 */
export type EnrichmentTrigger = "manual" | "agendado" | "criacao" | "troca_cnpj";

export interface EnrichmentFieldDto {
  fieldKey: string;
  value: unknown;
  source: string | null;
  sourceDetail: string | null;
  confidence: string | null;
  observedAt: string | null;
  updatedAt: string;
  isManual: boolean;
  suggestedValue: unknown;
  suggestedSource: string | null;
  suggestedAt: string | null;
}

export interface EnrichmentRunDto {
  id: string;
  status: string;
  triggerType: string;
  sources: string[];
  buckets: string[];
  estimatedTokens: number | null;
  tokensCharged: number;
  fieldsWritten: number;
  fieldsSkippedManual: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface EnrichmentQuotaDto {
  monthlyTokenCap: number | null;
  currentMonthTokens: number;
  remaining: number | null;
  usageMonth: string | null;
  refreshDays: number;
  econodataConfigured: boolean;
  /** N014: importar pessoas da Econodata. Desligado por padrão; só o Administrador liga. */
  decisionMakersEnabled: boolean;
  /** Saldo real da conta na Econodata — `null` quando não há credencial ou a consulta falhou. */
  providerBalance: number | null;
  providerBalanceError: string | null;
}

export interface CompanyEnrichmentDto {
  companyId: string;
  fields: EnrichmentFieldDto[];
  latestRun: EnrichmentRunDto | null;
  quota: EnrichmentQuotaDto;
}

interface CompanyRow {
  id: string;
  name: string;
  taxId: string | null;
  domain: string | null;
}

/**
 * **Orquestrador único de enriquecimento** (doc 14 §2 Fase 4, escopos 1 a 3).
 *
 * Substitui a divisão anterior em que `cnpj-enrichment` (BrasilAPI) e `account-intelligence`
 * (Econodata) eram módulos independentes que gravavam em lugares diferentes sem saber um do
 * outro. Aqui as duas fontes produzem o MESMO vocabulário de campos (`enrichment-fields.ts`) e
 * este serviço decide, campo a campo, o que grava.
 *
 * ### As três regras que governam a escrita
 *
 * 1. **Campo editado à mão nunca é sobrescrito** (a regra dura do escopo 2). O valor que a
 *    fonte trouxe não é jogado fora: vira `suggested_value`, para a ficha poder mostrar a
 *    divergência sem decidir pelo usuário.
 * 2. **Precedência entre fontes é fixa e declarada.** Para o conjunto puramente cadastral
 *    (CNAE, situação, natureza jurídica, porte RFB, endereço, razão social) a BrasilAPI tem
 *    precedência: é espelho direto da Receita Federal, é gratuita e não gasta cota. A Econodata
 *    preenche esses campos apenas quando a BrasilAPI não respondeu — e é a única fonte de tudo
 *    o mais (faturamento, headcount, decisores, tecnologias). Sem uma regra fixa, duas fontes
 *    disputando o mesmo campo dariam resultado diferente conforme a ordem de chegada.
 * 3. **A cota é verificada ANTES de gastar.** `X-Estimate-Only` dá o custo exato sem debitar;
 *    só se couber no que resta do teto do mês a chamada paga é confirmada. O consumo somado é o
 *    REAL (`X-Tokens-Charged`), nunca a estimativa.
 *
 * ### O que este serviço não faz
 * Não decide sozinho quando enriquecer. D07 é explícito: manual + agendado + teto, **nunca**
 * automático na criação. O gatilho agendado é uma varredura do Temporal que chama
 * `enrichCompany` com `trigger: "agendado"` — a mesma porta, sem caminho paralelo.
 */
@Injectable()
export class EnrichmentService {
  private readonly logger = new Logger(EnrichmentService.name);

  /**
   * Campos cadastrais em que a BrasilAPI ganha da Econodata quando as duas responderam.
   * Ver regra 2 acima.
   */
  private static readonly BRASILAPI_PRECEDENCE = new Set([
    "legalName",
    "tradeName",
    "cnaeCode",
    "cnaeDescription",
    "cnaeSecondary",
    "registrationStatus",
    "legalNature",
    "companySize",
    "address",
  ]);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(CnpjEnrichmentService) private readonly cnpjEnrichment: CnpjEnrichmentService,
  ) {}

  // --- credencial (D05) --------------------------------------------------------------------

  /**
   * Chave da Econodata **da organização**, decifrada de `integration_settings` (D05: "por
   * organização, cifrada no banco — sai do `.env`").
   *
   * ⚠ Não há fallback para `process.env.ECONODATA_API_KEY`, e isso é deliberado. Um fallback de
   * instalação faria uma organização sem credencial gastar silenciosamente o saldo da conta da
   * plataforma — e o consumo apareceria no teto da organização errada. Sem credencial, o
   * enriquecimento roda só com a BrasilAPI e diz isso no relatório da execução.
   */
  private async loadEconodataKey(tenantContext: TenantContext): Promise<string | null> {
    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("integration_settings")
        .select(["enabled", "secret_ciphertext as secretCiphertext"])
        .where("integration_key", "=", ECONODATA_INTEGRATION_KEY)
        .executeTakeFirst(),
    );
    if (!row?.enabled || !row.secretCiphertext) return null;
    try {
      const secrets = JSON.parse(decryptSecret(row.secretCiphertext)) as { apiKey?: unknown };
      const key = typeof secrets.apiKey === "string" ? secrets.apiKey.trim() : "";
      return key.length > 0 ? key : null;
    } catch (err) {
      // Blob ilegível é erro de operação (chave de cifra trocada), não do usuário — registra e
      // segue sem Econodata, em vez de derrubar o enriquecimento inteiro.
      this.logger.error(
        `credencial Econodata da organização ${tenantContext.organizationId} não pôde ser decifrada: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  // --- cota (D07) --------------------------------------------------------------------------

  private currentMonthStart(): string {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  }

  /**
   * Consumo do mês corrente, com virada de mês resolvida na LEITURA em vez de por um job de
   * meia-noite: se `enrichment_usage_month` é de um mês anterior, o acumulado que vale é zero.
   * Um job de virada seria mais uma coisa para falhar em silêncio no dia 1º.
   */
  private async readQuota(
    trx: Transaction<Database>,
    organizationId: string,
  ): Promise<{
    cap: number | null;
    used: number;
    month: string | null;
    refreshDays: number;
    decisionMakers: boolean;
  }> {
    const org = await trx
      .selectFrom("organizations")
      .select([
        "enrichment_monthly_token_cap as cap",
        "enrichment_current_month_tokens as used",
        "enrichment_usage_month as month",
        "enrichment_refresh_days as refreshDays",
        "enrichment_decision_makers_enabled as decisionMakers",
      ])
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow();

    const month = org.month ? new Date(org.month).toISOString().slice(0, 10) : null;
    const currentMonth = this.currentMonthStart();
    return {
      cap: org.cap ?? null,
      used: month === currentMonth ? org.used : 0,
      month,
      refreshDays: org.refreshDays,
      decisionMakers: org.decisionMakers,
    };
  }

  /**
   * **Reserva atômica de cota, ANTES de gastar** (Alto A1 da revisão de segurança da Fase 4).
   *
   * A versão anterior era um read-modify-write em JavaScript: lia o acumulado, checava o teto e
   * só depois da chamada paga gravava `used + tokens` — em transação separada. O revisor mostrou
   * o furo: 200 execuções em paralelo leem `used = 0`, todas passam no gate, todas gastam, e no
   * fim cada uma grava `0 + o próprio custo`. O acumulado final é o de **uma** execução, e o lote
   * seguinte passa de novo. O teto não segurava dinheiro nenhum.
   *
   * Agora é **um único UPDATE condicional**: o incremento e a verificação do teto acontecem na
   * mesma instrução, e o Postgres serializa as escritas concorrentes na mesma linha. Quem não
   * couber no teto simplesmente não afeta nenhuma linha — `undefined` de volta significa
   * "bloqueado", sem corrida possível.
   *
   * A virada de mês entra na própria expressão (`case when`), pelo mesmo motivo de `readQuota`:
   * um job de meia-noite é mais uma coisa para falhar no dia 1º.
   *
   * Devolve `null` quando a reserva não coube; caso contrário, o novo acumulado.
   */
  private async reserveTokens(
    trx: Transaction<Database>,
    organizationId: string,
    tokens: number,
  ): Promise<{ used: number } | null> {
    if (tokens <= 0) return { used: (await this.readQuota(trx, organizationId)).used };
    const month = this.currentMonthStart();
    const result = await sql<{ used: number }>`
      update organizations
         set enrichment_current_month_tokens =
               (case when enrichment_usage_month = ${month}::date
                     then enrichment_current_month_tokens else 0 end) + ${tokens},
             enrichment_usage_month = ${month}::date
       where id = ${organizationId}
         and (
           enrichment_monthly_token_cap is null
           or (case when enrichment_usage_month = ${month}::date
                    then enrichment_current_month_tokens else 0 end) + ${tokens}
              <= enrichment_monthly_token_cap
         )
      returning enrichment_current_month_tokens as used
    `.execute(trx);
    return result.rows[0] ?? null;
  }

  /**
   * Acerta a reserva contra o consumo REAL depois da chamada.
   *
   * A reserva usa a estimativa, que é um teto — a Econodata frequentemente cobra menos (ou zero,
   * na janela de re-acesso gratuito de 24h). Sem este acerto, uma organização que re-enriquecesse
   * as mesmas empresas veria o teto se esgotar por gasto que nunca existiu.
   *
   * `greatest(0, …)` porque o acerto pode ser negativo e o acumulado nunca deve ficar abaixo de
   * zero, mesmo se um mês virar entre a reserva e o acerto.
   */
  private async settleTokens(
    trx: Transaction<Database>,
    organizationId: string,
    reserved: number,
    actual: number,
  ): Promise<void> {
    const delta = actual - reserved;
    if (delta === 0) return;
    await sql`
      update organizations
         set enrichment_current_month_tokens =
               greatest(0, enrichment_current_month_tokens + ${delta})
       where id = ${organizationId}
    `.execute(trx);
  }

  async getQuota(tenantContext: TenantContext): Promise<EnrichmentQuotaDto> {
    const quota = await withTenant(this.db, tenantContext, (trx) =>
      this.readQuota(trx, tenantContext.organizationId),
    );
    const apiKey = await this.loadEconodataKey(tenantContext);

    let providerBalance: number | null = null;
    let providerBalanceError: string | null = null;
    if (apiKey) {
      try {
        // Endpoint grátis (`X-Tokens-Charged: 0`, verificado) — consultar o saldo real não
        // consome saldo, então a tela pode mostrá-lo sem ressalva.
        providerBalance = await fetchBalance(apiKey);
      } catch (err) {
        providerBalanceError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      monthlyTokenCap: quota.cap,
      currentMonthTokens: quota.used,
      remaining: quota.cap === null ? null : Math.max(0, quota.cap - quota.used),
      usageMonth: quota.month,
      refreshDays: quota.refreshDays,
      econodataConfigured: apiKey !== null,
      decisionMakersEnabled: quota.decisionMakers,
      providerBalance,
      providerBalanceError,
    };
  }

  async updateQuotaSettings(
    tenantContext: TenantContext,
    settings: {
      monthlyTokenCap?: number | null;
      refreshDays?: number;
      decisionMakersEnabled?: boolean;
      supplierNoticeAccepted?: boolean;
    },
  ): Promise<EnrichmentQuotaDto> {
    if (settings.decisionMakersEnabled && !settings.supplierNoticeAccepted) {
      throw new BadRequestException(
        "para ligar a importação de decisores, confirme que leu o aviso e que o fornecedor foi validado",
      );
    }
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("organizations")
        .set({
          ...(settings.monthlyTokenCap !== undefined
            ? { enrichment_monthly_token_cap: settings.monthlyTokenCap }
            : {}),
          ...(settings.refreshDays !== undefined
            ? { enrichment_refresh_days: settings.refreshDays }
            : {}),
          ...(settings.decisionMakersEnabled !== undefined
            ? { enrichment_decision_makers_enabled: settings.decisionMakersEnabled }
            : {}),
        })
        .where("id", "=", tenantContext.organizationId)
        .execute();
      if (settings.decisionMakersEnabled) {
        await inserirEvento(trx, tenantContext, {
          action: "enrichment.decision_makers.notice_accepted",
          entityTable: "organizations",
          entityId: tenantContext.organizationId,
          detalhes: { notice_version: DECISION_MAKERS_NOTICE_VERSION },
        });
      }
    });
    return this.getQuota(tenantContext);
  }

  // --- leitura -------------------------------------------------------------------------------

  private mapField(row: {
    field_key: string;
    value: unknown;
    source: string | null;
    source_detail: string | null;
    confidence: string | null;
    observed_at: Date | null;
    updated_at: Date;
    is_manual: boolean;
    suggested_value: unknown;
    suggested_source: string | null;
    suggested_at: Date | null;
  }): EnrichmentFieldDto {
    return {
      fieldKey: row.field_key,
      value: row.value,
      source: row.source,
      sourceDetail: row.source_detail,
      confidence: row.confidence,
      observedAt: row.observed_at ? new Date(row.observed_at).toISOString() : null,
      updatedAt: new Date(row.updated_at).toISOString(),
      isManual: row.is_manual,
      suggestedValue: row.suggested_value,
      suggestedSource: row.suggested_source,
      suggestedAt: row.suggested_at ? new Date(row.suggested_at).toISOString() : null,
    };
  }

  private mapRun(row: {
    id: string;
    status: string;
    trigger_type: string;
    sources: string[];
    buckets: string[];
    estimated_tokens: number | null;
    tokens_charged: number;
    fields_written: number;
    fields_skipped_manual: number;
    error_message: string | null;
    started_at: Date;
    finished_at: Date | null;
  }): EnrichmentRunDto {
    return {
      id: row.id,
      status: row.status,
      triggerType: row.trigger_type,
      sources: row.sources,
      buckets: row.buckets,
      estimatedTokens: row.estimated_tokens,
      tokensCharged: row.tokens_charged,
      fieldsWritten: row.fields_written,
      fieldsSkippedManual: row.fields_skipped_manual,
      errorMessage: row.error_message,
      startedAt: new Date(row.started_at).toISOString(),
      finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    };
  }

  /**
   * CRM-E passo 0 (classe do bug do CRM-B): a empresa precisa estar no recorte do viewer. Sem
   * `viewerEmail` (varredura automática, trabalho interno) não há recorte; com ele, o Executivo e o
   * Visualizador só alcançam a empresa que é deles — a de outro dono é 404, como em
   * `GET /companies/:id`.
   */
  private async assertCompanyInScope(
    trx: Transaction<Database>,
    companyId: string,
    viewerEmail?: string,
    read = false,
  ): Promise<void> {
    let builder = trx.selectFrom("companies").select(["id"]).where("id", "=", companyId);
    if (viewerEmail) {
      // CRM-L12: leitura segue o critério da lista (própria OU sem dono); escrita só a própria.
      const ownerScope = read
        ? await resolveCompanyReadCondition(trx, viewerEmail)
        : await resolveOwnerRowCondition(trx, viewerEmail, "companies");
      if (ownerScope) builder = builder.where(ownerScope);
    }
    const company = await builder.executeTakeFirst();
    if (!company) throw new NotFoundException("empresa não encontrada");
  }

  async getCompanyEnrichment(
    tenantContext: TenantContext,
    companyId: string,
    viewerEmail?: string,
  ): Promise<CompanyEnrichmentDto> {
    const { fields, latestRun } = await withTenant(this.db, tenantContext, async (trx) => {
      await this.assertCompanyInScope(trx, companyId, viewerEmail, true);

      const fieldRows = await trx
        .selectFrom("company_enrichment_fields")
        .selectAll()
        .where("company_id", "=", companyId)
        .orderBy("field_key")
        .execute();

      const runRow = await trx
        .selectFrom("enrichment_runs")
        .selectAll()
        .where("company_id", "=", companyId)
        .orderBy("started_at", "desc")
        .limit(1)
        .executeTakeFirst();

      return {
        fields: fieldRows.map((row) => this.mapField(row)),
        latestRun: runRow ? this.mapRun(runRow) : null,
      };
    });

    return { companyId, fields, latestRun, quota: await this.getQuota(tenantContext) };
  }

  async listRuns(
    tenantContext: TenantContext,
    companyId: string,
    viewerEmail?: string,
  ): Promise<EnrichmentRunDto[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (viewerEmail) await this.assertCompanyInScope(trx, companyId, viewerEmail, true);
      const rows = await trx
        .selectFrom("enrichment_runs")
        .selectAll()
        .where("company_id", "=", companyId)
        .orderBy("started_at", "desc")
        .limit(50)
        .execute();
      return rows.map((row) => this.mapRun(row));
    });
  }

  // --- escrita manual ------------------------------------------------------------------------

  /**
   * Marca um campo como **editado à mão**. A partir daqui nenhum enriquecimento o sobrescreve.
   *
   * É chamado de dois lugares: do card de enriquecimento (o usuário corrige o headcount que a
   * Econodata errou) e de `CompaniesService.update` (o usuário edita a razão social pelo
   * formulário da empresa — o campo é o mesmo, e seria absurdo protegê-lo num caminho e não no
   * outro; a lição está registrada em
   * `feedback_precedencia_dado_nao_confiavel_criacao_execucao`).
   */
  async setManualField(
    tenantContext: TenantContext,
    companyId: string,
    fieldKey: string,
    value: unknown,
    viewerEmail?: string,
  ): Promise<EnrichmentFieldDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.assertCompanyInScope(trx, companyId, viewerEmail);

      await this.writeManualField(trx, tenantContext.organizationId, companyId, fieldKey, value);
      const row = await trx
        .selectFrom("company_enrichment_fields")
        .selectAll()
        .where("company_id", "=", companyId)
        .where("field_key", "=", fieldKey)
        .executeTakeFirstOrThrow();
      return this.mapField(row);
    });
  }

  private async writeManualField(
    trx: Transaction<Database>,
    organizationId: string,
    companyId: string,
    fieldKey: string,
    value: unknown,
  ): Promise<void> {
    const now = new Date().toISOString();
    await trx
      .insertInto("company_enrichment_fields")
      .values({
        organization_id: organizationId,
        company_id: companyId,
        field_key: fieldKey,
        value: JSON.stringify(value ?? null),
        source: "manual",
        source_detail: null,
        confidence: "alta",
        observed_at: now,
        is_manual: true,
      })
      .onConflict((oc) =>
        oc.columns(["organization_id", "company_id", "field_key"]).doUpdateSet({
          value: JSON.stringify(value ?? null),
          source: "manual",
          source_detail: null,
          confidence: "alta",
          observed_at: now,
          is_manual: true,
          // A sugestão pendente da fonte é limpa: o usuário acabou de decidir.
          suggested_value: null,
          suggested_source: null,
          suggested_at: null,
        }),
      )
      .execute();

    await this.projectToCompanyColumns(trx, companyId, [
      {
        fieldKey,
        value,
        source: "econodata",
        sourceDetail: null,
        confidence: null,
        observedAt: null,
      },
    ]);
  }

  /**
   * Ponte chamada por `CompaniesService.update`: os campos do formulário de empresa que também
   * são campos enriquecidos passam a contar como edição manual. Sem isto, editar a razão social
   * pela tela de Empresa e depois re-enriquecer devolveria o valor da fonte — exatamente o
   * comportamento que o escopo 2 proíbe.
   */
  async markCompanyFieldsManual(
    tenantContext: TenantContext,
    companyId: string,
    changes: Record<string, unknown>,
  ): Promise<void> {
    const entries = Object.entries(changes).filter(([key]) => key in FIELD_TO_COMPANY_COLUMN);
    if (entries.length === 0) return;
    await withTenant(this.db, tenantContext, async (trx) => {
      for (const [fieldKey, value] of entries) {
        await this.writeManualField(trx, tenantContext.organizationId, companyId, fieldKey, value);
      }
    });
  }

  // --- projeção para colunas de `companies` -----------------------------------------------------

  /**
   * Espelha nas colunas escalares de `companies` os campos que a LISTA filtra/ordena. A fonte de
   * verdade da proveniência continua sendo `company_enrichment_fields`; isto aqui é índice, não
   * um segundo registro — por isso só os campos declarados no mapa entram.
   */
  private async projectToCompanyColumns(
    trx: Transaction<Database>,
    companyId: string,
    fields: EnrichedField[],
  ): Promise<void> {
    const update: Record<string, unknown> = {};

    for (const field of fields) {
      if (field.fieldKey === "headcount" || field.fieldKey === "annualRevenue") {
        // Campos de FAIXA: viram três colunas (valor, mínimo, máximo) para a lista poder
        // filtrar por intervalo sem desmontar jsonb.
        const range = field.value as {
          value?: number | null;
          min?: number | null;
          max?: number | null;
        };
        const prefix = field.fieldKey === "headcount" ? "headcount" : "annual_revenue";
        update[prefix] = range?.value ?? null;
        update[`${prefix}_min`] = range?.min ?? null;
        update[`${prefix}_max`] = range?.max ?? null;
        continue;
      }
      /**
       * `Object.hasOwn` e não `mapa[chave]` (Baixo B2 da revisão de segurança da Fase 4): a chave
       * vem do corpo de uma requisição, e `"__proto__"`/`"constructor"` devolveriam um valor
       * herdado truthy que viraria nome de coluna e derrubaria a query com 500. Não é injeção —
       * o Kysely escapa o identificador — mas é erro não tratado a partir de entrada do usuário.
       */
      if (Object.hasOwn(FIELD_TO_COMPANY_JSON_COLUMN, field.fieldKey)) {
        const jsonColumn =
          FIELD_TO_COMPANY_JSON_COLUMN[field.fieldKey as keyof typeof FIELD_TO_COMPANY_JSON_COLUMN];
        update[jsonColumn] = JSON.stringify(field.value ?? null);
        continue;
      }
      if (Object.hasOwn(FIELD_TO_COMPANY_COLUMN, field.fieldKey)) {
        const column =
          FIELD_TO_COMPANY_COLUMN[field.fieldKey as keyof typeof FIELD_TO_COMPANY_COLUMN];
        update[column] = field.value ?? null;
      }
    }

    if (Object.keys(update).length === 0) return;
    await trx
      .updateTable("companies")
      .set(update as never)
      .where("id", "=", companyId)
      .execute();
  }

  // --- execução ------------------------------------------------------------------------------

  /**
   * Aplica os campos coletados, respeitando as três regras da documentação da classe.
   * Devolve quantos foram escritos e quantos foram preservados por edição manual.
   */
  private async applyFields(
    trx: Transaction<Database>,
    organizationId: string,
    companyId: string,
    runId: string,
    fields: EnrichedField[],
    opts: { preservarRazaoSocial?: boolean } = {},
  ): Promise<{ written: number; skippedManual: number; suggested: number }> {
    const existing = await trx
      .selectFrom("company_enrichment_fields")
      .select(["field_key as fieldKey", "is_manual as isManual"])
      .where("company_id", "=", companyId)
      .execute();
    const manualKeys = new Set(existing.filter((row) => row.isManual).map((row) => row.fieldKey));

    // Regra 2 — precedência fixa entre fontes dentro da MESMA execução.
    const winners = new Map<string, EnrichedField>();
    for (const field of fields) {
      const current = winners.get(field.fieldKey);
      if (!current) {
        winners.set(field.fieldKey, field);
        continue;
      }
      const preferBrasilApi = EnrichmentService.BRASILAPI_PRECEDENCE.has(field.fieldKey);
      const currentIsBrasilApi = current.source === "brasilapi";
      const candidateIsBrasilApi = field.source === "brasilapi";
      if (preferBrasilApi ? candidateIsBrasilApi && !currentIsBrasilApi : !candidateIsBrasilApi) {
        winners.set(field.fieldKey, field);
      }
    }

    let written = 0;
    let skippedManual = 0;
    /** Fase 3 do doc 20 — campos estimados, gravados como sugestão em vez de valor efetivo. */
    let suggested = 0;
    const projectable: EnrichedField[] = [];
    const now = new Date().toISOString();

    for (const field of winners.values()) {
      if (manualKeys.has(field.fieldKey)) {
        // Regra 1 — não sobrescreve, mas também não descarta: guarda como sugestão.
        await trx
          .updateTable("company_enrichment_fields")
          .set({
            suggested_value: JSON.stringify(field.value ?? null),
            suggested_source: field.source,
            suggested_at: now,
          })
          .where("company_id", "=", companyId)
          .where("field_key", "=", field.fieldKey)
          .execute();
        skippedManual += 1;
        continue;
      }

      // Fase 3 do doc 20 — **campo estimado nunca entra sozinho**.
      //
      // `confidence: 'baixa'` é a própria fonte dizendo que estimou: a Econodata devolve
      // `origem: "Presumido"` para o que ela deduziu em vez de observar (ver
      // `confidenceFromOrigin` em `enrichment-fields.ts`). Até esta fase esse campo era gravado
      // em `value` e projetado na coluna de `companies` exatamente como um dado vindo da Receita
      // Federal — a regra que o dono fixou ("campo verificável contra fonte entra sozinho; campo
      // estimado nunca") não estava implementada em lugar nenhum.
      //
      // O caminho da sugestão não é novo: é o MESMO que o produto já usa para não sobrescrever
      // um campo editado à mão (`skippedManual`, logo acima). O estimado fica visível na ficha,
      // com origem e data ao lado, e vira valor efetivo só quando um humano aceitar.
      if (field.confidence === "baixa") {
        await trx
          .insertInto("company_enrichment_fields")
          .values({
            organization_id: organizationId,
            company_id: companyId,
            field_key: field.fieldKey,
            value: null,
            source: null,
            source_detail: null,
            confidence: null,
            enrichment_run_id: runId,
            is_manual: false,
            suggested_value: JSON.stringify(field.value ?? null),
            suggested_source: field.source,
            suggested_at: now,
          })
          .onConflict((oc) =>
            oc.columns(["organization_id", "company_id", "field_key"]).doUpdateSet({
              // `value` NÃO é tocado: se já havia um valor verificado ali, ele continua sendo o
              // efetivo, e a estimativa fica ao lado como sugestão — nunca por cima.
              suggested_value: JSON.stringify(field.value ?? null),
              suggested_source: field.source,
              suggested_at: now,
              enrichment_run_id: runId,
            }),
          )
          .execute();
        suggested += 1;
        continue;
      }

      await trx
        .insertInto("company_enrichment_fields")
        .values({
          organization_id: organizationId,
          company_id: companyId,
          field_key: field.fieldKey,
          value: JSON.stringify(field.value ?? null),
          source: field.source,
          source_detail: field.sourceDetail,
          confidence: field.confidence,
          observed_at: field.observedAt,
          enrichment_run_id: runId,
          is_manual: false,
        })
        .onConflict((oc) =>
          oc.columns(["organization_id", "company_id", "field_key"]).doUpdateSet({
            value: JSON.stringify(field.value ?? null),
            source: field.source,
            source_detail: field.sourceDetail,
            confidence: field.confidence,
            observed_at: field.observedAt,
            enrichment_run_id: runId,
          }),
        )
        .execute();
      written += 1;
      // `projectable` é o que vira coluna escalar em `companies` — a fonte que a LISTA usa para
      // filtrar e ordenar. Um campo estimado nunca chega aqui, e é isso que impede a estimativa
      // de virar, na prática, o valor do CRM.
      projectable.push(field);
    }

    // Execução automática (criação/troca de CNPJ): a razão social que a pessoa acabou de digitar
    // na coluna não é trocada pela do cartão — o campo enriquecido guarda a do cartão ao lado.
    let aProjetar = projectable;
    if (opts.preservarRazaoSocial) {
      const atual = await trx
        .selectFrom("companies")
        .select("legal_name")
        .where("id", "=", companyId)
        .executeTakeFirst();
      if (atual?.legal_name) aProjetar = projectable.filter((f) => f.fieldKey !== "legalName");
    }
    await this.projectToCompanyColumns(trx, companyId, aProjetar);
    return { written, skippedManual, suggested };
  }

  /**
   * Enriquecimento real de uma empresa. Nunca lança por falha de fonte externa: a execução é
   * registrada com o status honesto (`parcial`, `falha`, `bloqueado_cota`) e o chamador decide o
   * que fazer. Lança apenas para erro de USO (empresa inexistente, CNPJ inválido) — que é o que
   * o usuário pode corrigir.
   */
  async enrichCompany(
    tenantContext: TenantContext,
    companyId: string,
    options: {
      trigger: EnrichmentTrigger;
      requestedByUserId?: string | null;
      buckets?: readonly EconodataBucket[];
      /** Puxa o organograma completo paginado além do preview do bucket. Custa mais. */
      includeFullOrgChart?: boolean;
      /** Rota HTTP: recorte de linhas do viewer (CRM-E passo 0). Ausente = trabalho interno. */
      viewerEmail?: string;
      /**
       * Gatilho AUTOMÁTICO (CRM-L11b): só a fonte gratuita, sem Econodata e sem cota (D07 — nada
       * pago sem alguém pedir), e a razão social digitada não é sobrescrita na coluna.
       */
      automatico?: boolean;
      /** Cartão que o chamador acabou de consultar (nome da empresa na criação): evita 2ª consulta. */
      cartaoJaConsultado?: CnpjEnrichmentResult | null;
    },
  ): Promise<EnrichmentRunDto> {
    const company = await withTenant(this.db, tenantContext, async (trx) => {
      let rowBuilder = trx
        .selectFrom("companies")
        .select(["id", "name", "tax_id as taxId", "domain"])
        .where("id", "=", companyId);
      if (options.viewerEmail) {
        const ownerScope = await resolveOwnerRowCondition(trx, options.viewerEmail, "companies");
        if (ownerScope) rowBuilder = rowBuilder.where(ownerScope);
      }
      const row = await rowBuilder.executeTakeFirst();
      if (!row) throw new NotFoundException("empresa não encontrada");
      return row as CompanyRow;
    });

    const digits = company.taxId ? normalizeCnpj(company.taxId) : "";
    if (!digits || !isValidCnpj(digits)) {
      throw new BadRequestException(
        "esta empresa não tem um CNPJ válido cadastrado — o enriquecimento identifica a empresa pelo CNPJ nas duas fontes",
      );
    }

    // N014: com decisores desligados, o bucket de pessoas nem é pedido (nem cobrado).
    const { decisionMakers } = await withTenant(this.db, tenantContext, (trx) =>
      this.readQuota(trx, tenantContext.organizationId),
    );
    const buckets = (options.buckets ?? ECONODATA_DEFAULT_BUCKETS).filter(
      (bucket) => decisionMakers || bucket !== "contatosAvancados",
    );

    const runId = await withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("enrichment_runs")
        .values({
          organization_id: tenantContext.organizationId,
          company_id: companyId,
          status: "em_execucao",
          trigger_type: options.trigger,
          requested_by_user_id: options.requestedByUserId ?? null,
          buckets: [...buckets],
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      return inserted.id;
    });

    const collected: EnrichedField[] = [];
    const sourcesUsed: string[] = [];
    const problems: string[] = [];
    let estimatedTokens: number | null = null;
    let tokensCharged = 0;
    let quotaBlocked = false;

    // --- fonte 1: Receita Federal via data-proxy do CMSaaS (gratuita, sem cota) ------------
    // TAREFA X2 (Fase 2) — antes chamava brasilapi.com.br direto; o dono fechou essa porta em
    // 23/09/2026 ("o produto instalado nunca fala com fornecedor externo"). `source` continua
    // "brasilapi" (categoria, ver cnpj-enrichment.types.ts) — só a chamada de rede mudou.
    let cartao: CnpjEnrichmentResult | null = null;
    try {
      const result =
        options.cartaoJaConsultado ??
        (await this.cnpjEnrichment.consultarFonte(digits, tenantContext.organizationId));
      cartao = result;
      collected.push(...fieldsFromBrasilApi(result));
      sourcesUsed.push("brasilapi");
      // Ordem do dono, 23/09/2026: os sócios chegam à empresa como CANDIDATOS a stakeholder —
      // nunca confirmados sozinhos. `upsertPartners` só grava em `people`/`company_people`
      // (mesmo caminho de `upsertContacts` para a Econodata, alguns parágrafos abaixo); quem
      // confirma um candidato como `opportunity_stakeholders` continua sendo
      // `StakeholdersService.confirm`, disparado por um clique real do vendedor
      // (`stakeholders.service.ts`, migration 0079) — automatizar essa confirmação seria
      // reintroduzir exatamente o que aquela fase proibiu.
      if (result.partners.length > 0) {
        await this.upsertPartners(tenantContext, companyId, result.partners);
      }
    } catch (err) {
      // CnpjLookupUnavailableError já traz mensagem "indisponível agora" (TAREFA X2, ponto 3)
      // — nunca precisa de rótulo extra, e nunca deve ser confundida com "não encontrado".
      const rotulo = err instanceof CnpjLookupUnavailableError ? "" : "Receita Federal: ";
      problems.push(`${rotulo}${err instanceof Error ? err.message : String(err)}`);
    }

    // --- fonte 2: Econodata (paga, com cota e credencial por organização) -------------------
    const apiKey = options.automatico ? null : await this.loadEconodataKey(tenantContext);
    if (!apiKey || buckets.length === 0) {
      // CRM-F3N (ordem do dono, 07/12/2026: "só não mostrar"): fonte NÃO configurada não é falha
      // nem resultado parcial — o status considera só as fontes configuradas. `parcial` fica
      // para a falha real de uma fonte que está configurada (o `catch` abaixo e a Receita).
    } else {
      try {
        // Custo exato ANTES de gastar. Sem isto o teto só descobriria o estouro depois de pago.
        const searchEstimate = await estimateSearch(apiKey, {
          cnpjDigits: digits,
          buckets,
          itemLimit: ITEM_LIMIT,
        });
        estimatedTokens = searchEstimate;

        /**
         * ⚠ **A estimativa é um teto, não a cobrança.** Medido em 12/08/2026: `X-Estimate-Only`
         * devolveu 3.945 tokens para uma consulta que, por cair na janela de re-acesso gratuito
         * de 24h da Econodata, cobrou **0**. A estimativa não conhece o que a conta já comprou.
         *
         * O gate continua sendo a estimativa, e isso é deliberado: errar para o lado de bloquear
         * uma chamada que seria grátis é recuperável (o usuário tenta de novo ou o admin sobe o
         * teto); errar para o lado de deixar passar é gasto irreversível na conta do cliente. A
         * diferença é devolvida por `settleTokens` assim que o custo real é conhecido.
         */
        const reserved = await withTenant(this.db, tenantContext, (trx) =>
          this.reserveTokens(trx, tenantContext.organizationId, searchEstimate),
        );

        if (!reserved) {
          quotaBlocked = true;
          const quota = await withTenant(this.db, tenantContext, (trx) =>
            this.readQuota(trx, tenantContext.organizationId),
          );
          const remaining = quota.cap === null ? 0 : Math.max(0, quota.cap - quota.used);
          problems.push(
            `teto mensal de enriquecimento atingido: esta consulta custaria ${searchEstimate} tokens e restam ${remaining} no mês`,
          );
        } else {
          // Tudo o que a Econodata cobrar daqui em diante já está reservado; o acerto no `finally`
          // devolve a diferença. Nenhum caminho de saída pode pular esse acerto, senão a reserva
          // vira gasto fantasma que o cliente não fez.
          let reservedTotal = searchEstimate;
          try {
            const search = await searchCompany(apiKey, {
              cnpjDigits: digits,
              buckets,
              itemLimit: ITEM_LIMIT,
            });
            tokensCharged += search.tokensCharged;
            const payload = search.body.empresa;
            if (payload) {
              collected.push(...fieldsFromEconodata(payload));
              sourcesUsed.push("econodata");

              const contacts = [
                ...(payload.contatosAvancados?.decisores?.itens ?? []),
                ...(payload.contatosAvancados?.colaboradores?.itens ?? []),
              ];

              if (decisionMakers && options.includeFullOrgChart) {
                /**
                 * Paginação obrigatória do escopo 1: o bucket traz só um preview capado
                 * (`temMais`/`total` dizem o quanto ficou de fora).
                 *
                 * **Alto A2 da revisão de segurança**: antes, este laço cobrava FORA do gate de
                 * cota — a reserva cobria só a busca, e cada página (medida em 350 tokens) era
                 * somada depois do fato. Uma organização com 100 tokens restantes passava no gate
                 * com uma busca de 90 e em seguida gastava milhares aqui, sem nada checar. Agora
                 * cada página é estimada e **reservada antes** de ser pedida; a primeira que não
                 * couber interrompe o laço e é dita no relatório da execução.
                 */
                let page = 1;
                let totalPages = 1;
                do {
                  const pageEstimate = await estimatePeoplePage(apiKey, digits, {
                    role: "decisores",
                    page,
                    pageSize: PEOPLE_PAGE_SIZE,
                  });
                  const pageReserved = await withTenant(this.db, tenantContext, (trx) =>
                    this.reserveTokens(trx, tenantContext.organizationId, pageEstimate),
                  );
                  if (!pageReserved) {
                    problems.push(
                      `organograma completo interrompido na página ${page}: o teto mensal não cobre mais ${pageEstimate} tokens`,
                    );
                    break;
                  }
                  reservedTotal += pageEstimate;

                  const pageResult = await fetchPeoplePage(apiKey, digits, {
                    role: "decisores",
                    page,
                    pageSize: PEOPLE_PAGE_SIZE,
                  });
                  tokensCharged += pageResult.tokensCharged;
                  contacts.push(...pageResult.body.itens);
                  totalPages = pageResult.body.totalPaginas ?? 1;
                  page += 1;
                } while (page <= Math.min(totalPages, MAX_PEOPLE_PAGES));
              }

              if (decisionMakers) await this.upsertContacts(tenantContext, companyId, contacts);
            }
          } finally {
            await withTenant(this.db, tenantContext, (trx) =>
              this.settleTokens(trx, tenantContext.organizationId, reservedTotal, tokensCharged),
            );
          }
        }
      } catch (err) {
        if (err instanceof EconodataInsufficientBalanceError) {
          quotaBlocked = true;
        }
        const isConfig = err instanceof EconodataNotConfiguredError;
        problems.push(`Econodata: ${err instanceof Error ? err.message : String(err)}`);
        this.logger[isConfig ? "warn" : "error"](
          `enriquecimento Econodata falhou para a empresa ${companyId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // --- gravação ----------------------------------------------------------------------------
    return withTenant(this.db, tenantContext, async (trx) => {
      const applied =
        collected.length > 0
          ? await this.applyFields(trx, tenantContext.organizationId, companyId, runId, collected, {
              preservarRazaoSocial: options.automatico === true,
            })
          : { written: 0, skippedManual: 0 };

      // O consumo já foi reservado e acertado durante a chamada (ver `reserveTokens`/
      // `settleTokens`) — somar de novo aqui contaria o gasto duas vezes.

      if (sourcesUsed.length > 0) {
        await trx
          .updateTable("companies")
          .set({
            enrichment_source: sourcesUsed[sourcesUsed.length - 1] ?? null,
            enriched_at: new Date().toISOString(),
            last_enrichment_run_id: runId,
            enrichment_sources: sourcesUsed,
          })
          .where("id", "=", companyId)
          .execute();
      }

      // Colunas que a tela e a lista leem direto e que o mapa de campos não projeta: quadro de
      // sócios (lido pelo vínculo econômico) e nome fantasia. Só no automático — o "Enriquecer
      // agora" nunca as tocou, e a fantasia digitada vence (`coalesce`). Respeita campo manual.
      if (options.automatico && cartao) {
        const manuais = new Set(
          (
            await trx
              .selectFrom("company_enrichment_fields")
              .select("field_key")
              .where("company_id", "=", companyId)
              .where("is_manual", "=", true)
              .execute()
          ).map((l) => l.field_key),
        );
        await trx
          .updateTable("companies")
          .set({
            ...(manuais.has("partners") ? {} : { partners: JSON.stringify(cartao.partners ?? []) }),
            trade_name: sql<
              string | null
            >`coalesce(trade_name, ${companyNameFrom(cartao).tradeName})`,
          } as never)
          .where("id", "=", companyId)
          .execute();
      }

      /**
       * Ordem do dono, 23/09/2026: "o enriquecimento da oportunidade também" — a PRIMEIRA
       * proposta real de campo de oportunidade a partir do CNPJ. `situação cadastral irregular`
       * já era tratado como risco comercial na ficha da empresa (`isIrregularRegistration`,
       * escopo 4); esta chamada é o que falta para o mesmo alerta chegar a `risks` de toda
       * oportunidade ABERTA da empresa — como SUGESTÃO em `opportunity_enrichment_suggestions`
       * (migration 0086, mesma tabela do ADR 0015), nunca como `UPDATE` em `opportunities`. Ver
       * `proposeIrregularRegistrationRisk` — ela NUNCA toca `stage_id`/`value`/`risks`.
       */
      await this.proposeIrregularRegistrationRisk(trx, tenantContext.organizationId, companyId);

      const status = quotaBlocked
        ? "bloqueado_cota"
        : sourcesUsed.length === 0
          ? "falha"
          : problems.length > 0
            ? "parcial"
            : "concluido";

      const updated = await trx
        .updateTable("enrichment_runs")
        .set({
          status,
          sources: sourcesUsed,
          estimated_tokens: estimatedTokens,
          tokens_charged: tokensCharged,
          fields_written: applied.written,
          fields_skipped_manual: applied.skippedManual,
          error_message: problems.length > 0 ? redactText(problems.join(" | ")) : null,
          finished_at: new Date().toISOString(),
        })
        .where("id", "=", runId)
        .returningAll()
        .executeTakeFirstOrThrow();

      return this.mapRun(updated);
    });
  }

  /**
   * CRM-L11b — o enriquecimento que roda SOZINHO (empresa criada com CNPJ pela tela ou pela
   * integração F3; CNPJ trocado na edição). É `enrichCompany` com a fonte gratuita: o mesmo
   * caminho do "Enriquecer agora" — cria a execução (`trigger_type` = `criacao`/`troca_cnpj`),
   * grava `company_enrichment_fields` e projeta as colunas. Chamar FORA da transação do
   * insert/PATCH. Nunca lança: fonte fora do ar vira execução `falha` e o salvamento já feito
   * não é afetado; "Enriquecer agora" continua disponível. Devolve `null` só se nem a execução
   * pôde ser registrada.
   */
  async enrichAutomatically(
    tenantContext: TenantContext,
    companyId: string,
    trigger: Extract<EnrichmentTrigger, "criacao" | "troca_cnpj">,
    cartaoJaConsultado?: CnpjEnrichmentResult | null,
  ): Promise<EnrichmentRunDto | null> {
    try {
      return await this.enrichCompany(tenantContext, companyId, {
        trigger,
        automatico: true,
        cartaoJaConsultado: cartaoJaConsultado ?? null,
      });
    } catch (err) {
      this.logger.warn(
        `empresa ${companyId}: enriquecimento automático (${trigger}) não registrado: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  /**
   * Grava os contatos trazidos pela Econodata. Delega em `PeopleService` — `people` tem dono
   * (doc 10 §2 item 3) e este módulo não escreve nela direto.
   */
  private async upsertContacts(
    tenantContext: TenantContext,
    companyId: string,
    people: Parameters<typeof normalizeEconodataPerson>[0][],
  ): Promise<void> {
    const seen = new Set<string>();
    for (const raw of people) {
      const contact = normalizeEconodataPerson(raw);
      if (!contact) continue;
      // A paginação pode repetir alguém que já veio no preview do bucket.
      const dedupKey = `${contact.name.toLowerCase()}|${contact.emails[0]?.toLowerCase() ?? ""}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      await this.people.upsertEnrichedContact(tenantContext, companyId, {
        name: contact.name,
        title: contact.title,
        emails: contact.emails,
        // ⚠ Vazio de propósito: **o decisor da Econodata não tem telefone**. O cliente antigo
        // lia `d.telefone`, campo que não existe no contrato, e gravava `[undefined]`.
        phones: [],
        source: "econodata",
        department: contact.department,
        decisionLevel: contact.decisionLevel,
        observedAt: contact.observedAt,
      });
    }
  }

  /**
   * Grava o quadro societário (`qsa`) trazido pela BrasilAPI como CANDIDATOS a stakeholder —
   * `person_id` em `company_people` com `link_type: "socio"`. Só pessoa física entra: sócio
   * pessoa jurídica é OUTRA empresa (grupo econômico, `economic-link.ts`), não uma pessoa.
   * Delega em `PeopleService`, mesmo motivo de `upsertContacts`.
   */
  private async upsertPartners(
    tenantContext: TenantContext,
    companyId: string,
    partners: CnpjPartner[],
  ): Promise<void> {
    for (const partner of partners) {
      if (partner.kind !== "pessoa-fisica" || !partner.name) continue;
      await this.people.upsertEnrichedContact(tenantContext, companyId, {
        name: partner.name,
        // R4-8.2: qualificação societária nunca é cargo.
        title: null,
        partnerQualification: partner.qualification,
        emails: [],
        phones: [],
        source: "brasilapi",
        observedAt: partner.joinedOn,
        linkType: "socio",
      });
    }
  }

  /**
   * Sugestão de `risks` para toda oportunidade ABERTA da empresa, quando a situação cadastral
   * efetiva (a que está em `companies.registration_status` — respeita edição manual, ver
   * `writeManualField`) é irregular. NUNCA um `UPDATE` em `opportunities`: sempre um `INSERT`
   * em `opportunity_enrichment_suggestions` (migration 0086), a mesma tabela e a mesma
   * disciplina de proveniência do ADR 0015 — `stage_id` e `value` não são lidos nem escritos
   * aqui, e `risks`/`outcome_reason`/`probability`/`expected_close_date` humanos continuam
   * intocados até um humano aceitar a sugestão na tela de revisão.
   */
  private async proposeIrregularRegistrationRisk(
    trx: Transaction<Database>,
    organizationId: string,
    companyId: string,
  ): Promise<void> {
    const company = await trx
      .selectFrom("companies")
      .select(["registration_status as registrationStatus"])
      .where("id", "=", companyId)
      .executeTakeFirst();
    if (!isIrregularRegistration(company?.registrationStatus ?? null)) return;

    const openOpportunities = await trx
      .selectFrom("opportunities")
      .select(["id"])
      .where("company_id", "=", companyId)
      .where("status", "=", "aberta")
      .$call(whereOpportunityNotDeleted)
      .execute();
    if (openOpportunities.length === 0) return;

    const value = `CNPJ com situação cadastral irregular na Receita Federal: ${company!.registrationStatus}`;

    for (const opportunity of openOpportunities) {
      const existing = await trx
        .selectFrom("opportunity_enrichment_suggestions")
        .select(["id"])
        .where("opportunity_id", "=", opportunity.id)
        .where("field", "=", "risks")
        .where("value", "=", value)
        .where("status", "=", "sugerido")
        .executeTakeFirst();
      // Mesma situação cadastral já sugerida e ainda não revisada: nada muda, nada a superar —
      // sem isto, a varredura (que roda de novo a cada prazo de refresh) geraria uma linha
      // "superada" por execução mesmo quando o fato da Receita não mudou.
      if (existing) continue;

      // Decisão do dono C2-4 (Fase 2, tarefa C2): a sugestão nova supera as pendentes
      // anteriores do MESMO campo. Só chega aqui quando o valor MUDOU (o `continue` acima já
      // tratou "sem mudança") — antes, uma situação cadastral que mudasse de texto (ex. de uma
      // irregularidade para outra) inseria uma segunda linha e deixava a antiga `sugerido`
      // para sempre (achado do mapa funcional, item d).
      await trx
        .updateTable("opportunity_enrichment_suggestions")
        .set({ status: "superada" })
        .where("opportunity_id", "=", opportunity.id)
        .where("field", "=", "risks")
        .where("status", "=", "sugerido")
        .execute();

      await trx
        .insertInto("opportunity_enrichment_suggestions")
        .values({
          organization_id: organizationId,
          opportunity_id: opportunity.id,
          document_id: null,
          field: "risks",
          value,
          source: "cnpj",
          model: null,
          confidence: null,
        })
        .execute();
    }
  }

  // --- varredura agendada (escopo 3) ------------------------------------------------------------

  /**
   * Empresas da organização cujo enriquecimento passou do prazo configurado
   * (`organizations.enrichment_refresh_days`). `0` = agendamento desligado, que é o default —
   * ligar sozinho gastaria a cota do cliente sem ele pedir (D07).
   */
  async listCompaniesDueForRefresh(
    tenantContext: TenantContext,
    limit: number,
  ): Promise<{ id: string; name: string }[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const { refreshDays } = await this.readQuota(trx, tenantContext.organizationId);
      if (refreshDays <= 0) return [];
      const cutoff = new Date(Date.now() - refreshDays * 24 * 60 * 60 * 1000).toISOString();
      return (
        trx
          .selectFrom("companies")
          .select(["id", "name"])
          .where("tax_id", "is not", null)
          // D-ARQUIVAR (decisão do dono, 09/11/2026) — empresa arquivada não é reenriquecida
          // automaticamente; gastar a cota paga numa empresa que saiu de circulação não tem
          // valor para a organização.
          .where("archived_at", "is", null)
          .where((eb) =>
            eb.or([eb("enriched_at", "is", null), eb("enriched_at", "<", cutoff as never)]),
          )
          .orderBy("enriched_at", "asc")
          .limit(limit)
          .execute()
      );
    });
  }

  /** Guarda de permissão reusada pelo controller — enriquecer gasta dinheiro real. */
  assertCanSpend(hasBusinessWrite: boolean): void {
    if (!hasBusinessWrite) {
      throw new ForbiddenException(
        "enriquecer uma empresa consome cota paga — ação restrita a perfis com permissão de escrita",
      );
    }
  }
}
