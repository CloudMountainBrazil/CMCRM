import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { resolveOrgWideViewer } from "../../permissions/org-wide-viewer.js";
import { CompaniesService } from "../../companies/companies.service.js";
import { OpportunitiesService } from "../../opportunities/opportunities.service.js";
import type {
  ReadaiActionItem,
  ReadaiParticipant,
  ReadaiTopic,
} from "./read-ai-webhook-payload.js";
import {
  composeReadaiActionItems,
  composeReadaiBriefingSummary,
} from "./compose-readai-briefing.js";
import { ReadAiTemporalClientService } from "./read-ai-temporal-client.service.js";
import type { MatchReadaiMeetingDto } from "./dto/match-readai-meeting.dto.js";

const UNMATCHED_COLUMNS = [
  "id",
  "external_meeting_id as externalMeetingId",
  "summary",
  "participants",
  "topics",
  "action_items as actionItems",
  "received_at as receivedAt",
  "created_at as createdAt",
] as const;

/** Janela de tolerância para "reaproveitar" uma linha de `meetings` já processada internamente como a MESMA reunião que o Read.ai está reportando — o Read.ai não manda nenhum identificador que bata 1:1 com `meetings.id`, então a aproximação real possível é: mesma oportunidade, gênero certo de registro, processada, criada perto do horário em que o Read.ai recebeu o evento. Documentado como heurística própria (não do plano), não uma garantia. */
const DUAL_ANALYSIS_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Fase 7 do doc 14 — dono de `readai_meetings` do lado de `apps/api`: fila de resolução manual
 * (`GET .../unmatched`, `POST .../match`, `POST .../discard`). O matching AUTOMÁTICO (disparado
 * pelo webhook) roda no worker (`infra/temporal/src/activities.ts`,
 * `processReadAiMeetingActivity`) — este serviço reimplementa deliberadamente a MESMA heurística
 * de "reaproveitar reunião interna já processada"/`has_dual_analysis` para o caminho manual,
 * porque os dois processos não compartilham módulo (mesmo motivo documentado em
 * `read-ai-temporal-client.service.ts`).
 */
@Injectable()
export class ReadAiService {
  private readonly logger = new Logger(ReadAiService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(ReadAiTemporalClientService)
    private readonly temporalClient: ReadAiTemporalClientService,
  ) {}

  /** Fila sem vínculo não tem dono e o texto é de cliente: só quem vê a organização. */
  async listUnmatched(
    tenantContext: TenantContext,
    viewerEmail: string,
    params: { limit: number; offset: number },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (!(await this.seesOrganization(trx, viewerEmail))) return [];
      return trx
        .selectFrom("readai_meetings")
        .select(UNMATCHED_COLUMNS)
        .where("status", "=", "nao_associada")
        .orderBy("received_at", "desc")
        .limit(params.limit)
        .offset(params.offset)
        .execute();
    });
  }

  private async seesOrganization(trx: Transaction<Database>, email: string): Promise<boolean> {
    return !(await resolveOrgWideViewer(trx, email)).restricted;
  }

  private async assertSeesOrganization(tenantContext: TenantContext, viewerEmail: string) {
    const sees = await withTenant(this.db, tenantContext, (trx) =>
      this.seesOrganization(trx, viewerEmail),
    );
    if (!sees) throw new NotFoundException("reunião do Read.ai não encontrada");
  }

  private async resolveViewerId(trx: Transaction<Database>, email: string): Promise<string> {
    const user = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new BadRequestException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  private async resolveSingleOpenOpportunity(
    trx: Transaction<Database>,
    companyId: string,
  ): Promise<string> {
    const rows = await trx
      .selectFrom("opportunities")
      .select(["id"])
      .where("company_id", "=", companyId)
      .where("status", "=", "aberta")
      .$call(whereOpportunityNotDeleted)
      .execute();
    if (rows.length === 0) {
      throw new BadRequestException(
        "a empresa informada não tem nenhuma oportunidade aberta — informe opportunityId explicitamente",
      );
    }
    if (rows.length > 1) {
      throw new BadRequestException(
        "a empresa informada tem mais de uma oportunidade aberta — informe opportunityId explicitamente",
      );
    }
    return rows[0]!.id;
  }

  async match(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: MatchReadaiMeetingDto,
  ) {
    await this.assertSeesOrganization(tenantContext, viewerEmail);
    // Validação real de posse cross-módulo — mesmo padrão de `assertCompanyRef`/
    // `assertOpportunityRef` (`tasks.service.ts`): chama o serviço DONO, nunca a tabela direto.
    try {
      await this.companies.findById(tenantContext, dto.companyId, viewerEmail);
    } catch {
      throw new BadRequestException("empresa inválida");
    }

    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("readai_meetings")
        .select([
          "id",
          "status",
          "summary",
          "transcript",
          "participants",
          "topics",
          "action_items as actionItems",
          "received_at as receivedAt",
        ])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    if (!row) throw new NotFoundException("reunião do Read.ai não encontrada");
    if (row.status === "associada")
      throw new BadRequestException("esta reunião já está associada a uma oportunidade");

    const opportunityId = dto.opportunityId ?? null;
    if (opportunityId) {
      let opportunity;
      try {
        opportunity = await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);
      } catch {
        throw new BadRequestException("oportunidade inválida");
      }
      if ((opportunity as { companyId: string | null }).companyId !== dto.companyId) {
        throw new BadRequestException("a oportunidade informada não pertence à empresa informada");
      }
    }

    const actorUserId = await withTenant(this.db, tenantContext, (trx) =>
      this.resolveViewerId(trx, viewerEmail),
    );

    const applied = await withTenant(this.db, tenantContext, async (trx) => {
      // De novo, travada: dois cliques em "Associar" criavam duas reuniões.
      const atual = await trx
        .selectFrom("readai_meetings")
        .select("status")
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (atual?.status === "associada")
        throw new BadRequestException("esta reunião já está associada a uma oportunidade");

      const resolvedOpportunityId =
        opportunityId ?? (await this.resolveSingleOpenOpportunity(trx, dto.companyId));

      const receivedAt = new Date(row.receivedAt as unknown as string);
      const windowStart = new Date(receivedAt.getTime() - DUAL_ANALYSIS_WINDOW_MS);
      const windowEnd = new Date(receivedAt.getTime() + DUAL_ANALYSIS_WINDOW_MS);

      const existingMeeting = await trx
        .selectFrom("meetings")
        .leftJoin("readai_meetings as other", "other.meeting_id", "meetings.id")
        .select(["meetings.id as id", "meetings.briefing_summary as briefingSummary"])
        .where("meetings.opportunity_id", "=", resolvedOpportunityId)
        .where("meetings.record_kind", "=", "reuniao")
        .where("meetings.status", "=", "processada")
        .where("meetings.created_at", ">=", windowStart)
        .where("meetings.created_at", "<=", windowEnd)
        .where("other.id", "is", null)
        .orderBy("meetings.created_at", "desc")
        .executeTakeFirst();

      let meetingId: string;
      let hasDualAnalysis: boolean;
      if (existingMeeting) {
        meetingId = existingMeeting.id;
        hasDualAnalysis = Boolean(existingMeeting.briefingSummary);
      } else {
        meetingId = randomUUID();
        const participants = (row.participants ?? []) as ReadaiParticipant[];
        const topics = (row.topics ?? []) as ReadaiTopic[];
        const actionItems = (row.actionItems ?? []) as ReadaiActionItem[];
        await trx
          .insertInto("meetings")
          .values({
            id: meetingId,
            organization_id: tenantContext.organizationId,
            title: `Reunião via Read.ai — ${receivedAt.toLocaleDateString("pt-BR")}`,
            kind: "externa",
            record_kind: "reuniao",
            company_id: dto.companyId,
            opportunity_id: resolvedOpportunityId,
            scheduled_at: receivedAt.toISOString(),
            attendee_names: participants.map((p) => p.name),
            status: "processada",
            transcript_text: row.transcript ?? null,
            transcript_provider: "read.ai",
            briefing_summary: composeReadaiBriefingSummary(row.summary, participants, topics),
            briefing_action_items: composeReadaiActionItems(actionItems),
            created_by_user_id: null,
          })
          .execute();
        hasDualAnalysis = false;
      }

      await trx
        .updateTable("readai_meetings")
        .set({
          meeting_id: meetingId,
          company_id: dto.companyId,
          opportunity_id: resolvedOpportunityId,
          status: "associada",
          matched_at: new Date().toISOString(),
          matched_by_user_id: actorUserId,
          match_method: "manual",
          has_dual_analysis: hasDualAnalysis,
        })
        .where("id", "=", row.id)
        .execute();

      return { meetingId, opportunityId: resolvedOpportunityId, hasDualAnalysis };
    });

    // Fora da transação de propósito (mesma disciplina de `triggerMeetingAgentRun`): iniciar o
    // workflow é I/O externo (Temporal), nunca deve segurar/abortar o COMMIT do match real já
    // persistido. Regra de dedup do plano: reunião com dupla análise já disparou o agente
    // quando foi processada internamente — disparar de novo pagaria uma segunda chamada de IA
    // pelos MESMOS dados e geraria uma segunda aprovação duplicada.
    if (!applied.hasDualAnalysis) {
      const runId = randomUUID();
      try {
        await withTenant(this.db, tenantContext, (trx) =>
          trx
            .insertInto("ai_runs")
            .values({
              id: runId,
              organization_id: tenantContext.organizationId,
              agent_key: "reunioes",
              trigger_type: "read-ai-match-manual",
              mode: "real",
              target_type: "opportunity",
              target_id: applied.opportunityId,
              input_snapshot: JSON.stringify({
                targetType: "opportunity",
                targetId: applied.opportunityId,
              }),
              status: "em_execucao",
              created_by_user_id: actorUserId,
            })
            .execute(),
        );
        await this.temporalClient.startAgentRun({
          runId,
          organizationId: tenantContext.organizationId,
          agentKey: "reunioes",
          targetType: "opportunity",
          targetId: applied.opportunityId,
          mode: "real",
          requestedByUserEmail: viewerEmail,
          prompt: null,
          conversationId: null,
          history: null,
        });
      } catch (err) {
        // Melhor esforço real (mesma disciplina do gatilho automático): o match em si já foi
        // persistido com sucesso — uma falha aqui só significa que o agente não rodou desta
        // vez, nunca desfaz o vínculo real já gravado.
        this.logger.error(
          `[read-ai] falha ao disparar agente 'reunioes' após match manual (opportunity=${applied.opportunityId}, melhor esforço): ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    return applied;
  }

  async discard(tenantContext: TenantContext, viewerEmail: string, id: string) {
    await this.assertSeesOrganization(tenantContext, viewerEmail);
    return withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("readai_meetings")
        .select(["id", "status"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new NotFoundException("reunião do Read.ai não encontrada");
      if (row.status === "associada")
        throw new BadRequestException(
          "reunião já associada não pode ser descartada — desfaça a associação primeiro",
        );

      await trx
        .updateTable("readai_meetings")
        .set({ status: "descartada" })
        .where("id", "=", id)
        .execute();
      return { id, status: "descartada" as const };
    });
  }
}
