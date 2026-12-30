import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { avisarTrocasParadas, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { tituloComNomeAtual } from "./titulo-atual.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
} from "../permissions/opportunity-scope.js";
import { avisoForaDeArquivado } from "../permissions/fora-de-arquivado.js";

const ROTA_DE_OPORTUNIDADE =
  /^\/app\/opportunities\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?/]|$)/i;

const NOTIFICATION_COLUMNS = [
  "notifications.id",
  "notifications.kind",
  "notifications.title",
  "notifications.body",
  "notifications.route",
  "notifications.source_table as sourceTable",
  "notifications.source_id as sourceId",
  "notifications.read_at as readAt",
  "notifications.created_at as createdAt",
] as const;

export interface CreateNotificationInput {
  kind: string;
  title: string;
  body?: string | null;
  route: string;
  sourceTable?: string | null;
  sourceId?: string | null;
}

/**
 * Dona de `notifications` (doc 10 §2 item 3, migration 0031, Fase 21 do doc 12 §3, Tema 8
 * Parte B) — sino real do Topbar, substitui `const NOTIFICATIONS = [...]` hardcoded.
 *
 * 2 caminhos reais de escrita (mesma disciplina de `sla_events`/`ai_runs`, doc 10 §6 item 1
 * já registrado em outras fases): (1) `apps/api`, com DI — `create()`/`createForOrgAdmins()`
 * abaixo, chamados por outros serviços do MESMO processo (ex. `ApprovalsService`); (2)
 * `infra/temporal`, sem DI — Activities gravam direto via Kysely na própria trx tenant-scoped
 * (`notifyUser`/`notifyOrgAdmins` em `activities.ts`), nunca chamando este serviço (processo
 * separado).
 */
@Injectable()
export class NotificationsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveViewerId(trx: Transaction<Database>, email: string): Promise<string> {
    const user = await trx
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new NotFoundException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  async create(tenantContext: TenantContext, userId: string, input: CreateNotificationInput) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .insertInto("notifications")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: userId,
          kind: input.kind,
          title: input.title,
          body: input.body ?? null,
          route: input.route,
          source_table: input.sourceTable ?? null,
          source_id: input.sourceId ?? null,
        })
        .execute(),
    );
  }

  /** Fallback real quando a fonte não tem 1 dono individual (doc 12 §3 Fase 21, mesma decisão da migration 0031). */
  async createForOrgAdmins(tenantContext: TenantContext, input: CreateNotificationInput) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const admins = await trx
        .selectFrom("users")
        .select("id")
        .where("role", "=", "org_admin")
        .execute();
      if (admins.length === 0) return;
      await trx
        .insertInto("notifications")
        .values(
          admins.map((admin) => ({
            organization_id: tenantContext.organizationId,
            user_id: admin.id,
            kind: input.kind,
            title: input.title,
            body: input.body ?? null,
            route: input.route,
            source_table: input.sourceTable ?? null,
            source_id: input.sourceId ?? null,
          })),
        )
        .execute();
    });
  }

  async list(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewerId = await this.resolveViewerId(trx, viewerEmail);
      await avisarTrocasParadas(trx, tenantContext.organizationId);
      const avisos = await trx
        .selectFrom("notifications")
        .select(NOTIFICATION_COLUMNS)
        .where("user_id", "=", viewerId)
        .where(avisoForaDeArquivado)
        .orderBy("created_at", "desc")
        .limit(50)
        .execute();

      // CRM-VIDEO5 (D10b): aviso de oportunidade que ainda existe mostra o NOME ATUAL dela, pela
      // leitura (o título gravado no banco não é reescrito). Uma consulta só para a página inteira.
      const idsDeOportunidade = new Set<string>();
      for (const aviso of avisos) {
        const achou = ROTA_DE_OPORTUNIDADE.exec(aviso.route);
        if (achou?.[1]) idsDeOportunidade.add(achou[1].toLowerCase());
      }
      if (idsDeOportunidade.size === 0) return avisos;
      // R5-02: o nome ATUAL só para quem ainda alcança a oportunidade; senão fica o gravado.
      const recorte = await resolveOpportunityScopeCondition(
        trx,
        await resolveOpportunityViewer(trx, viewerEmail),
      );
      const alcancadas = await trx
        .selectFrom("opportunities")
        .select(["id", "name"])
        .where("id", "in", [...idsDeOportunidade])
        .where("deleted_at", "is", null)
        .$if(recorte !== null, (qb) => qb.where(recorte!))
        .execute();
      const nomes = new Map(alcancadas.map((o) => [o.id.toLowerCase(), o.name]));
      return avisos.map((aviso) => {
        const id = ROTA_DE_OPORTUNIDADE.exec(aviso.route)?.[1]?.toLowerCase();
        const nome = id ? nomes.get(id) : undefined;
        return nome ? { ...aviso, title: tituloComNomeAtual(aviso.title, nome) } : aviso;
      });
    });
  }

  /**
   * CRM-VIDEO5 (D10a): "Marcar todos como lidos" — só os avisos do PRÓPRIO usuário, e só os que
   * ainda não foram lidos (a data da primeira leitura não é reescrita). Devolve quantos marcou.
   */
  async markAllRead(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewerId = await this.resolveViewerId(trx, viewerEmail);
      const marcadas = await trx
        .updateTable("notifications")
        .set({ read_at: new Date().toISOString() })
        .where("user_id", "=", viewerId)
        .where("read_at", "is", null)
        .where(avisoForaDeArquivado)
        .returning("id")
        .execute();
      return { marked: marcadas.length };
    });
  }

  async markRead(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewerId = await this.resolveViewerId(trx, viewerEmail);
      const existing = await trx
        .selectFrom("notifications")
        .select("id")
        .where("id", "=", id)
        .where("user_id", "=", viewerId)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("notificação não encontrada");
      await trx
        .updateTable("notifications")
        .set({ read_at: new Date().toISOString() })
        .where("id", "=", id)
        .execute();
      return trx
        .selectFrom("notifications")
        .select(NOTIFICATION_COLUMNS)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }
}
