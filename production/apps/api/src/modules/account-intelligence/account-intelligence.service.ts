import { HttpException, HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PeopleService } from "../people/people.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { AccountIntelligenceTemporalClientService } from "./account-intelligence-temporal-client.service.js";
import { EconodataNotConfiguredError, fetchContactsFromEconodata } from "./econodata.client.js";

const AGENT_KEY = "inteligencia-conta";

/**
 * Achado real de revisão de segurança desta fase (MÉDIO): nem o botão manual nem o gatilho
 * automático (`is_strategic` false→true) tinham qualquer controle de taxa/custo — diferente
 * do endpoint público de CNPJ da Fase 15 (`SimpleRateLimitGuard`, 20 req/min por IP). Aqui o
 * endpoint é autenticado (`BusinessWriteGuard`), mas um usuário autorizado ainda podia
 * espancar o botão (ou alternar `isStrategic` repetidamente) e gerar custo real ilimitado na
 * Econodata + consumir o orçamento mensal de IA da organização inteira. Cooldown real por
 * empresa (não por usuário/IP — o recurso caro é a EMPRESA sendo reconsultada) cobre os dois
 * gatilhos, porque os dois passam por `enrich()`.
 */
const COOLDOWN_MS = 10 * 60 * 1000;

export interface AccountIntelligenceCompanyRef {
  id: string;
  taxId: string | null;
  domain: string | null;
  name: string;
}

export interface ContactsRefreshResult {
  upserted: number;
  error: string | null;
}

/**
 * Dona real da orquestração de inteligência de conta (doc 12 §3 Fase 16) — NÃO consulta a
 * tabela `companies` diretamente (dono é `CompaniesModule`, doc 10 §2 item 3); recebe sempre
 * os dados da empresa já validados/buscados pelo chamador (`CompaniesController`/
 * `CompaniesService`). Dois passos reais, sempre nesta ordem: (1) `refreshContacts` —
 * enriquecimento "melhor esforço" de contatos via Econodata (nunca lança, uma falha externa
 * nunca bloqueia a análise, mesma disciplina de `CnpjEnrichmentService.tryEnrich`); (2)
 * `enrich` — cria o `ai_runs` real e inicia o MESMO workflow genérico de agente
 * (`aiAgentRunWorkflow`, agentKey='inteligencia-conta') já usado pelos outros 7 agentes, para
 * sintetizar mapa de influência/SOW/poder de compra a partir do dado bruto + histórico real
 * do CRM — nunca vindo pronto de um serviço externo (decisão do proprietário do produto,
 * Tema 2 da Fase 14).
 */
@Injectable()
export class AccountIntelligenceService {
  private readonly logger = new Logger(AccountIntelligenceService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(AccountIntelligenceTemporalClientService)
    private readonly temporalClient: AccountIntelligenceTemporalClientService,
  ) {}

  private async resolveActorId(
    tenantContext: TenantContext,
    email: string,
  ): Promise<string | null> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", email)
        .executeTakeFirst();
      return user?.id ?? null;
    });
  }

  /**
   * "Melhor esforço" (doc 00 §5 regra 9) — nunca lança; ausência de `ECONODATA_API_KEY` ou
   * falha de rede vira `{ upserted: 0, error: "..." }`, nunca bloqueia a síntese de IA (que
   * roda mesmo sem contato novo nenhum, usando o que já existe em `people`).
   */
  async refreshContacts(
    tenantContext: TenantContext,
    company: AccountIntelligenceCompanyRef,
  ): Promise<ContactsRefreshResult> {
    try {
      const result = await fetchContactsFromEconodata({
        taxId: company.taxId,
        domain: company.domain,
        name: company.name,
      });
      for (const contact of result.contacts) {
        await this.people.upsertEnrichedContact(tenantContext, company.id, {
          name: contact.name,
          title: contact.role,
          emails: contact.email ? [contact.email] : [],
          phones: contact.phone ? [contact.phone] : [],
          source: "econodata",
        });
      }
      return { upserted: result.contacts.length, error: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isConfig = err instanceof EconodataNotConfiguredError;
      this.logger[isConfig ? "warn" : "error"](
        `enriquecimento de contatos (Econodata) falhou para empresa ${company.id} (melhor esforço, não bloqueia a análise): ${message}`,
      );
      return { upserted: 0, error: message };
    }
  }

  /**
   * Orquestra os dois passos reais e devolve o `runId` para o chamador fazer polling em
   * `GET /companies/:id/account-intelligence` (mesmo padrão de `AiAgentsService.run`).
   * `triggerType` distingue no trace real (`ai_runs.trigger_type`) se veio do botão manual
   * "Enriquecer" ou do gatilho automático (conta marcada como estratégica).
   */
  async enrich(
    tenantContext: TenantContext,
    viewerEmail: string,
    company: AccountIntelligenceCompanyRef,
    triggerType: "manual" | "automatico" = "manual",
  ) {
    const latest = await this.getLatest(tenantContext, company.id);
    if (latest && Date.now() - new Date(latest.createdAt).getTime() < COOLDOWN_MS) {
      throw new HttpException(
        "esta empresa já teve um enriquecimento de inteligência de conta iniciado há menos de 10 minutos — aguarde antes de tentar novamente (controle real de custo: Econodata + orçamento de IA)",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const contactsResult = await this.refreshContacts(tenantContext, company);
    const actorId = await this.resolveActorId(tenantContext, viewerEmail);

    const run = await this.aiRuns.create(tenantContext, {
      agentKey: AGENT_KEY,
      triggerType,
      mode: "real",
      targetType: "company",
      targetId: company.id,
      inputSnapshot: {
        companyId: company.id,
        contactsUpserted: contactsResult.upserted,
        contactsError: contactsResult.error,
      },
      createdByUserId: actorId,
    });

    try {
      await this.temporalClient.startRun({
        runId: run.id,
        organizationId: tenantContext.organizationId,
        agentKey: AGENT_KEY,
        targetType: "company",
        targetId: company.id,
        mode: "real",
        requestedByUserEmail: viewerEmail,
      });
    } catch (err) {
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw new HttpException(
        `não foi possível iniciar a análise de inteligência de conta (Temporal indisponível): ${err instanceof Error ? err.message : String(err)}`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return {
      runId: run.id,
      contactsUpserted: contactsResult.upserted,
      contactsError: contactsResult.error,
    };
  }

  /** Última execução real do agente para a empresa — `null` se nunca rodou. */
  async getLatest(tenantContext: TenantContext, companyId: string) {
    const rows = await this.aiRuns.list(tenantContext, {
      agentKey: AGENT_KEY,
      targetType: "company",
      targetId: companyId,
    });
    return rows[0] ?? null;
  }
}
