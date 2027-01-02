import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { getAgentDefinition } from "../ai-agents/agent-catalog.js";
import {
  ACTION_TYPE_AUDIT,
  PROMOTION_THRESHOLD,
  getActionTypeAudit,
  isEligibleForPromotion,
  rejectionUpperBound,
  type ActionTypeAudit,
  type UndoVerdict,
} from "./autonomy-catalog.js";
import type { DecidePromotionDto } from "./dto/decide-promotion.dto.js";

/**
 * Fase 0 do doc 20 — a parte MEDIDA do instrumento de autonomia. Três perguntas, nesta ordem,
 * e nenhuma delas responde à seguinte sozinha:
 *
 * 1. **Quanto cada tipo de ação é aceito por humanos?** (`getAcceptance`) — com a métrica
 *    certa, `aprovados / (aprovados + rejeitados)`, e com os pendentes contados à parte.
 * 2. **O desfazer reverte de fato?** (`getEligibility`) — auditoria por `actionType`, cruzando
 *    o veredito estático de `autonomy-catalog.ts` com o que existe de verdade no
 *    `ai_action_undo_log` desta organização.
 * 3. **Dá para propor a promoção?** (`listProposals`) — só quando 1 e 2 dizem que sim, e
 *    ainda assim a decisão é do dono (D03).
 */

/** Espelha `ai_autonomy_promotions.state`. */
export type PromotionState = "proposta" | "aprovada" | "recusada";

export interface AcceptanceRow {
  actionType: string;
  label: string;
  approved: number;
  rejected: number;
  /** `aprovados / (aprovados + rejeitados)` — null quando NENHUM humano decidiu ainda (A04). */
  acceptanceRate: number | null;
  humanDecisions: number;
  distinctDeciders: number;
  firstDecisionAt: Date | null;
  lastDecisionAt: Date | null;
  /** Fora da janela de decisão de propósito: pendência acumulada é um problema próprio. */
  pending: number;
  oldestPendingAt: Date | null;
  /** Limite superior do IC 95% da rejeição real (regra dos três) — a incerteza ao lado da taxa. */
  rejectionUpperBound: number | null;
}

export interface EligibilityRow extends ActionTypeAudit {
  eligible: boolean;
  /** Entradas de desfazer gravadas nesta organização para este `actionType`. */
  undoEntries: number;
  /** Quantas já foram efetivamente desfeitas — o desfazer exercido, não só disponível. */
  undoneEntries: number;
  /**
   * Entradas que o desfazer RECUSARIA hoje por falta do valor anterior. Só faz sentido para
   * `update_lead_field` (o ramo que depende de `previousValue`); nos demais é 0 por construção.
   */
  entriesMissingPreviousValue: number;
}

export interface PromotionProposal {
  actionType: string;
  label: string;
  agentKeys: string[];
  acceptance: AcceptanceRow;
  eligible: boolean;
  /**
   * Fase 1 do doc 20 — o veredito do DESFAZER, separado de `eligible`. Os dois coincidiam
   * enquanto o único inelegível era também o único irreversível; desde que o merge de contato
   * passou a reverter de fato, dizer "não elegível" na coluna do desfazer afirmaria que a ação
   * não pode ser revertida, o que é falso. Reversível e promovível são eixos diferentes.
   */
  undoVerdict: UndoVerdict;
  /** Fora da promoção pela decisão do dono, qualquer que seja a taxa de aceite (D02). */
  blockedByD02: boolean;
  /** Já promovido para automático nesta organização (`ai_agent_settings.auto_action_types`). */
  automatic: boolean;
  /** true quando taxa, volume e número de decisores passam do limiar. */
  meetsThreshold: boolean;
  /** O que falta, em português, para o dono entender a recusa sem abrir o código. */
  blockers: string[];
  /** Última decisão do dono sobre este `actionType`, se houver. */
  lastDecision: {
    state: PromotionState;
    decidedAt: Date | null;
    decidedByUserName: string | null;
    note: string | null;
  } | null;
}

@Injectable()
export class AiAutonomyService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /**
   * A medição agrega `approval_items` da organização INTEIRA, sem recorte por dono — a mesma
   * classe de dado que a tela de Relatórios entrega. Achado M5 da revisão de segurança da
   * Fase 5 (registrado em `ORG_WIDE_TOOLS`): superfície que agrega a org inteira exige a mesma
   * permissão da tela de Relatórios, e não apenas a de governança de IA. Mesmo padrão, mesma
   * checagem e mesma mensagem de `AiAgentsService.assertOrgWideAgentAllowed`.
   */
  private async assertOrgWideReadAllowed(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<void> {
    const allowed = await withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      if (!user) return false;
      if (user.role === "org_admin") return true;
      const capabilities = Array.isArray(user.capabilities) ? (user.capabilities as string[]) : [];
      return capabilities.includes("reports.view");
    });
    if (!allowed) {
      throw new ForbiddenException(
        "a medição de aceitação consolida números da organização inteira e exige permissão de relatórios",
      );
    }
  }

  private async resolveActorUserId(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<string> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
      return user.id;
    });
  }

  /**
   * Entregável 1 da Fase 0 — a taxa de aceite por `actionType`, com a métrica que não mente.
   *
   * Duas janelas DIFERENTES, de propósito:
   * - as decisões (aprovado/rejeitado) contam por `decided_at` dentro de `windowDays`, porque
   *   o que interessa é o comportamento atual do time e do prompt;
   * - os pendentes contam SEM janela, com a idade do mais antigo. Cortar os pendentes por
   *   janela esconderia exatamente os que mais importam — a pendência acumulada é o problema
   *   próprio que o achado A04 mandou mostrar separado, não um detalhe da taxa.
   */
  async getAcceptance(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ windowDays: number; rows: AcceptanceRow[] }> {
    await this.assertOrgWideReadAllowed(tenantContext, viewerEmail);
    const windowDays = PROMOTION_THRESHOLD.windowDays;

    const rows = await withTenant(this.db, tenantContext, async (trx) => {
      const decided = await trx
        .selectFrom("approval_items")
        .select((eb) => [
          sql<string>`payload ->> 'actionType'`.as("actionType"),
          eb.fn.count<string>(sql`case when status = 'aprovado' then 1 end`).as("approved"),
          eb.fn.count<string>(sql`case when status = 'rejeitado' then 1 end`).as("rejected"),
          eb.fn.count<string>(sql`distinct decided_by_user_id`).as("distinctDeciders"),
          eb.fn.min<Date | null>("decided_at").as("firstDecisionAt"),
          eb.fn.max<Date | null>("decided_at").as("lastDecisionAt"),
        ])
        .where(sql<boolean>`payload ->> 'actionType'`, "is not", null)
        .where("status", "in", ["aprovado", "rejeitado"])
        .where("decided_at", ">=", sql<Date>`now() - make_interval(days => ${windowDays})`)
        .groupBy(sql`payload ->> 'actionType'`)
        .execute();

      const pending = await trx
        .selectFrom("approval_items")
        .select((eb) => [
          sql<string>`payload ->> 'actionType'`.as("actionType"),
          eb.fn.countAll<string>().as("pending"),
          eb.fn.min<Date | null>("created_at").as("oldestPendingAt"),
        ])
        .where(sql<boolean>`payload ->> 'actionType'`, "is not", null)
        .where("status", "=", "pendente")
        .groupBy(sql`payload ->> 'actionType'`)
        .execute();

      return { decided, pending };
    });

    const decidedByType = new Map(rows.decided.map((row) => [row.actionType, row]));
    const pendingByType = new Map(rows.pending.map((row) => [row.actionType, row]));

    // A união dos `actionType` conhecidos pelo catálogo com os que aparecem no banco: um
    // `actionType` histórico que o dispatcher já não executa continua contando na medição, e
    // aparece com o próprio nome em vez de sumir sem aviso.
    const keys = new Set<string>([
      ...ACTION_TYPE_AUDIT.map((entry) => entry.actionType),
      ...decidedByType.keys(),
      ...pendingByType.keys(),
    ]);

    const result: AcceptanceRow[] = [...keys].map((actionType) => {
      const decidedRow = decidedByType.get(actionType);
      const pendingRow = pendingByType.get(actionType);
      const approved = Number(decidedRow?.approved ?? 0);
      const rejected = Number(decidedRow?.rejected ?? 0);
      const humanDecisions = approved + rejected;
      return {
        actionType,
        label: getActionTypeAudit(actionType)?.label ?? actionType,
        approved,
        rejected,
        // Nunca `aprovados / itens`: sem nenhuma decisão humana a taxa não existe, e mostrar
        // 0% ou 100% aqui seria a mentira que o achado A04 descreve.
        acceptanceRate: humanDecisions > 0 ? approved / humanDecisions : null,
        humanDecisions,
        distinctDeciders: Number(decidedRow?.distinctDeciders ?? 0),
        firstDecisionAt: decidedRow?.firstDecisionAt ?? null,
        lastDecisionAt: decidedRow?.lastDecisionAt ?? null,
        pending: Number(pendingRow?.pending ?? 0),
        oldestPendingAt: pendingRow?.oldestPendingAt ?? null,
        rejectionUpperBound: rejected === 0 ? rejectionUpperBound(humanDecisions) : null,
      };
    });

    result.sort(
      (a, b) => b.humanDecisions - a.humanDecisions || a.actionType.localeCompare(b.actionType),
    );
    return { windowDays, rows: result };
  }

  /**
   * Entregável 2 da Fase 0 — a auditoria de elegibilidade. O veredito por `actionType` vem da
   * leitura do código (`autonomy-catalog.ts`); os números ao lado vêm do
   * `ai_action_undo_log` real desta organização, para o dono ver se o desfazer foi alguma vez
   * EXERCIDO e não apenas se ele existe.
   */
  async getEligibility(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<EligibilityRow[]> {
    await this.assertOrgWideReadAllowed(tenantContext, viewerEmail);

    const counts = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_action_undo_log")
        .select((eb) => [
          "action_type as actionType",
          eb.fn.countAll<string>().as("undoEntries"),
          eb.fn.count<string>(sql`case when undone_at is not null then 1 end`).as("undoneEntries"),
          eb.fn
            .count<string>(
              sql`case when undo_payload ? 'previousValue' and undo_payload ->> 'previousValue' is null then 1 end`,
            )
            .as("entriesMissingPreviousValue"),
        ])
        .groupBy("action_type")
        .execute(),
    );
    const byType = new Map(counts.map((row) => [row.actionType, row]));

    return ACTION_TYPE_AUDIT.map((entry) => {
      const row = byType.get(entry.actionType);
      return {
        ...entry,
        eligible: isEligibleForPromotion(entry),
        undoEntries: Number(row?.undoEntries ?? 0),
        undoneEntries: Number(row?.undoneEntries ?? 0),
        entriesMissingPreviousValue: Number(row?.entriesMissingPreviousValue ?? 0),
      };
    });
  }

  /** `ai_agent_settings.auto_action_types` de toda a organização, achatado num Set. */
  async listAutomaticActionTypes(tenantContext: TenantContext): Promise<Set<string>> {
    const rows = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_agent_settings")
        .select(["agent_key as agentKey", "auto_action_types as autoActionTypes"])
        .execute(),
    );
    const set = new Set<string>();
    for (const row of rows) {
      const parsed =
        typeof row.autoActionTypes === "string"
          ? (JSON.parse(row.autoActionTypes) as unknown)
          : row.autoActionTypes;
      if (Array.isArray(parsed)) for (const item of parsed) set.add(String(item));
    }
    return set;
  }

  /**
   * Entregável 3 da Fase 0 — o mecanismo de promoção (D03). O sistema PROPÕE; quem decide é o
   * dono. Nada aqui muda estado: é a leitura que alimenta o cartão "aceito 47 de 48 vezes por
   * 3 pessoas diferentes — promover para automático?".
   */
  async listProposals(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ threshold: typeof PROMOTION_THRESHOLD; proposals: PromotionProposal[] }> {
    const [{ rows: acceptance }, eligibility, automatic] = await Promise.all([
      this.getAcceptance(tenantContext, viewerEmail),
      this.getEligibility(tenantContext, viewerEmail),
      this.listAutomaticActionTypes(tenantContext),
    ]);

    const decisions = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_autonomy_promotions")
        .leftJoin("users as decider", "decider.id", "ai_autonomy_promotions.decided_by_user_id")
        .select([
          "ai_autonomy_promotions.action_type as actionType",
          "ai_autonomy_promotions.state as state",
          "ai_autonomy_promotions.decided_at as decidedAt",
          "ai_autonomy_promotions.note as note",
          "decider.name as decidedByUserName",
        ])
        .orderBy("ai_autonomy_promotions.created_at", "desc")
        .execute(),
    );
    const lastDecisionByType = new Map<string, (typeof decisions)[number]>();
    for (const row of decisions) {
      if (!lastDecisionByType.has(row.actionType)) lastDecisionByType.set(row.actionType, row);
    }

    const acceptanceByType = new Map(acceptance.map((row) => [row.actionType, row]));

    const proposals = eligibility.map<PromotionProposal>((entry) => {
      const row = acceptanceByType.get(entry.actionType) ?? {
        actionType: entry.actionType,
        label: entry.label,
        approved: 0,
        rejected: 0,
        acceptanceRate: null,
        humanDecisions: 0,
        distinctDeciders: 0,
        firstDecisionAt: null,
        lastDecisionAt: null,
        pending: 0,
        oldestPendingAt: null,
        rejectionUpperBound: null,
      };
      const blockers: string[] = [];
      if (entry.blockedByD02) {
        blockers.push(
          "permanentemente fora da promoção — a IA nunca fala com o cliente sem revisão humana, qualquer que seja a taxa de aceite",
        );
      }
      if (entry.manualReason) {
        blockers.push(`sempre precisa de aprovação de uma pessoa: ${entry.manualReason}`);
      }
      if (!entry.eligible && !entry.blockedByD02 && !entry.manualReason) {
        blockers.push(`desfazer não reverte de fato: ${entry.undoReason}`);
      }
      if (row.humanDecisions < PROMOTION_THRESHOLD.minHumanDecisions) {
        blockers.push(
          `${row.humanDecisions} de ${PROMOTION_THRESHOLD.minHumanDecisions} decisões humanas necessárias`,
        );
      }
      if (row.distinctDeciders < PROMOTION_THRESHOLD.minDistinctDeciders) {
        blockers.push(
          `${row.distinctDeciders} de ${PROMOTION_THRESHOLD.minDistinctDeciders} pessoas distintas necessárias`,
        );
      }
      if (
        row.acceptanceRate !== null &&
        row.acceptanceRate < PROMOTION_THRESHOLD.minAcceptanceRate
      ) {
        blockers.push(
          `taxa de aceite de ${(row.acceptanceRate * 100).toFixed(1)}%, abaixo dos ${(PROMOTION_THRESHOLD.minAcceptanceRate * 100).toFixed(0)}% exigidos`,
        );
      }
      const last = lastDecisionByType.get(entry.actionType);
      return {
        actionType: entry.actionType,
        label: entry.label,
        agentKeys: entry.agentKeys,
        acceptance: row,
        eligible: entry.eligible,
        undoVerdict: entry.undoVerdict,
        blockedByD02: entry.blockedByD02,
        manualReason: entry.manualReason,
        // Promoção antiga de um tipo que hoje exige pessoa não vale mais.
        automatic: !entry.manualReason && automatic.has(entry.actionType),
        meetsThreshold: blockers.length === 0,
        blockers,
        lastDecision: last
          ? {
              state: last.state as PromotionState,
              decidedAt: last.decidedAt,
              decidedByUserName: last.decidedByUserName,
              note: last.note,
            }
          : null,
      };
    });

    return { threshold: PROMOTION_THRESHOLD, proposals };
  }

  /**
   * A decisão do dono (D03). `OrgAdminGuard` no controller — a promoção muda o que a IA faz
   * sem perguntar, e isso é decisão de administrador da organização, não de quem consulta.
   *
   * As duas travas de elegibilidade são reavaliadas AQUI, e não só na leitura: uma proposta
   * carregada na tela antes de alguém mexer no catálogo não pode virar promoção depois. E a
   * evidência numérica do momento da decisão é gravada junto — a trilha precisa dizer com que
   * número o dono decidiu, não apenas que ele decidiu.
   */
  async decide(
    tenantContext: TenantContext,
    viewerEmail: string,
    actionType: string,
    dto: DecidePromotionDto,
  ) {
    const entry = getActionTypeAudit(actionType);
    if (!entry) throw new NotFoundException("tipo de ação desconhecido");
    const actorUserId = await this.resolveActorUserId(tenantContext, viewerEmail);

    if (dto.state === "aprovada") {
      if (entry.blockedByD02) {
        throw new ForbiddenException(
          "este tipo de ação está permanentemente fora da promoção — a IA nunca fala com o cliente sem revisão humana",
        );
      }
      if (entry.manualReason) {
        throw new ForbiddenException(
          `este tipo de ação sempre precisa de aprovação de uma pessoa: ${entry.manualReason}`,
        );
      }
      if (!isEligibleForPromotion(entry)) {
        throw new ForbiddenException(
          `o desfazer deste tipo de ação não reverte de fato: ${entry.undoReason}`,
        );
      }
      const { proposals } = await this.listProposals(tenantContext, viewerEmail);
      const proposal = proposals.find((item) => item.actionType === actionType);
      if (!proposal?.meetsThreshold) {
        throw new ForbiddenException(
          `este tipo de ação ainda não atingiu o limiar: ${proposal?.blockers.join("; ") ?? "sem medição"}`,
        );
      }
    }

    const { rows } = await this.getAcceptance(tenantContext, viewerEmail);
    const evidence = rows.find((row) => row.actionType === actionType) ?? null;

    return withTenant(this.db, tenantContext, async (trx) => {
      // Dois cliques: o segundo espera e recebe a decisão que acabou de ser gravada.
      const trava = [tenantContext.organizationId, actionType].join(":");
      await sql`select pg_advisory_xact_lock(hashtext(${trava}))`.execute(trx);
      const repetida = await trx
        .selectFrom("ai_autonomy_promotions")
        .select(["id", "action_type as actionType", "state", "decided_at as decidedAt", "note"])
        .where("action_type", "=", actionType)
        .where("decided_at", ">", sql<Date>`now() - interval '10 seconds'`)
        .orderBy("decided_at", "desc")
        .executeTakeFirst();
      if (repetida?.state === dto.state && repetida.note === (dto.note ?? null)) return repetida;

      const inserted = await trx
        .insertInto("ai_autonomy_promotions")
        .values({
          organization_id: tenantContext.organizationId,
          action_type: actionType,
          state: dto.state,
          note: dto.note ?? null,
          evidence: JSON.stringify({ threshold: PROMOTION_THRESHOLD, acceptance: evidence }),
          decided_by_user_id: actorUserId,
          decided_at: new Date().toISOString(),
        })
        .returning(["id", "action_type as actionType", "state", "decided_at as decidedAt", "note"])
        .executeTakeFirstOrThrow();

      // D03, segunda metade: "o sistema aplica em `ai_agent_settings`". A aplicação é por
      // `actionType` e não por agente — o agente Reuniões propõe quatro sub-ações com
      // reversibilidade diferente entre si, e promover o agente inteiro promoveria junto o que
      // não passou pelo limiar. Por isso `auto_action_types` é uma lista dentro da linha do
      // agente, e `autonomy_level` continua sendo o nível BASE, intocado por esta operação.
      for (const agentKey of entry.agentKeys) {
        if (!getAgentDefinition(agentKey)) continue;
        const existing = await trx
          .selectFrom("ai_agent_settings")
          .select(["id", "auto_action_types as autoActionTypes"])
          .where("agent_key", "=", agentKey)
          .executeTakeFirst();
        const current: string[] = existing
          ? (() => {
              const parsed =
                typeof existing.autoActionTypes === "string"
                  ? (JSON.parse(existing.autoActionTypes) as unknown)
                  : existing.autoActionTypes;
              return Array.isArray(parsed) ? parsed.map(String) : [];
            })()
          : [];
        const next =
          dto.state === "aprovada"
            ? [...new Set([...current, actionType])]
            : current.filter((item) => item !== actionType);
        if (existing) {
          await trx
            .updateTable("ai_agent_settings")
            .set({
              auto_action_types: JSON.stringify(next),
              updated_by_user_id: actorUserId,
            })
            .where("id", "=", existing.id)
            .execute();
        } else if (next.length > 0) {
          await trx
            .insertInto("ai_agent_settings")
            .values({
              organization_id: tenantContext.organizationId,
              agent_key: agentKey,
              enabled: true,
              autonomy_level: null,
              auto_action_types: JSON.stringify(next),
              updated_by_user_id: actorUserId,
            })
            .execute();
        }
      }

      return inserted;
    });
  }
}
