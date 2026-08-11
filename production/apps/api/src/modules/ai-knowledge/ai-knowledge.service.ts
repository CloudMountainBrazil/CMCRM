import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateKnowledgeEntryDto } from "./dto/create-knowledge-entry.dto.js";
import type { UpdateKnowledgeEntryDto } from "./dto/update-knowledge-entry.dto.js";

const COLUMNS = [
  "ai_knowledge_entries.id",
  "ai_knowledge_entries.title",
  "ai_knowledge_entries.content",
  "ai_knowledge_entries.tags",
  "ai_knowledge_entries.source",
  "ai_knowledge_entries.created_by_user_id as createdByUserId",
  "ai_knowledge_entries.archived_at as archivedAt",
  "ai_knowledge_entries.created_at as createdAt",
  "ai_knowledge_entries.updated_at as updatedAt",
] as const;

/**
 * Dona de `ai_knowledge_entries` (doc 10 §2 item 3, Fase 10) — base de conhecimento
 * corporativo curado (doc 01 §10.4 "bases de conhecimento"), CRUD real por trás de
 * `/app/admin/ai/knowledge`. `findRelevant()` (usado por `ai-agents`) é retrieval TEXTUAL
 * simples (ILIKE via `f_unaccent`, mesmo índice trigram já usado por `opportunities`/
 * `ai_knowledge_entries_title_trgm_idx`) — decisão desta fase, registrada no relatório: RAG
 * vetorial (embeddings, pgvector já disponível desde a Fase 6) fica para trabalho futuro,
 * sem caso de uso real nesta fase que exija busca semântica em vez de palavra-chave.
 */
@Injectable()
export class AiKnowledgeService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveActorId(trx: Transaction<Database>, email: string): Promise<string | null> {
    const user = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirst();
    return user?.id ?? null;
  }

  async list(tenantContext: TenantContext, includeArchived = false) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx.selectFrom("ai_knowledge_entries").select(COLUMNS);
      if (!includeArchived) builder = builder.where("ai_knowledge_entries.archived_at", "is", null);
      return builder.orderBy("ai_knowledge_entries.created_at", "desc").limit(500).execute();
    });
  }

  async findById(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const entry = await trx
        .selectFrom("ai_knowledge_entries")
        .select(COLUMNS)
        .where("ai_knowledge_entries.id", "=", id)
        .executeTakeFirst();
      if (!entry) throw new NotFoundException("entrada de conhecimento não encontrada");
      return entry;
    });
  }

  /** Consumido só internamente por `ai-agents` (não exposto por rota HTTP própria) — top N por relevância textual simples contra um termo de busca (ex. nome da empresa/lead). */
  async findRelevant(tenantContext: TenantContext, searchTerm: string, limit = 3) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (!searchTerm.trim()) {
        return trx
          .selectFrom("ai_knowledge_entries")
          .select(COLUMNS)
          .where("ai_knowledge_entries.archived_at", "is", null)
          .orderBy("ai_knowledge_entries.created_at", "desc")
          .limit(limit)
          .execute();
      }
      return trx
        .selectFrom("ai_knowledge_entries")
        .select(COLUMNS)
        .where("ai_knowledge_entries.archived_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("ai_knowledge_entries.title", "ilike", `%${searchTerm}%`),
            eb("ai_knowledge_entries.content", "ilike", `%${searchTerm}%`),
          ]),
        )
        .orderBy("ai_knowledge_entries.created_at", "desc")
        .limit(limit)
        .execute();
    });
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateKnowledgeEntryDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const actorId = await this.resolveActorId(trx, viewerEmail);
      const inserted = await trx
        .insertInto("ai_knowledge_entries")
        .values({
          organization_id: tenantContext.organizationId,
          title: dto.title,
          content: dto.content,
          tags: dto.tags ?? [],
          source: dto.source ?? null,
          created_by_user_id: actorId,
        })
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();
      return inserted;
    });
  }

  async update(tenantContext: TenantContext, id: string, dto: UpdateKnowledgeEntryDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("ai_knowledge_entries")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("entrada de conhecimento não encontrada");
      await trx
        .updateTable("ai_knowledge_entries")
        .set({
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.content !== undefined ? { content: dto.content } : {}),
          ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
          ...(dto.source !== undefined ? { source: dto.source } : {}),
          ...(dto.archived !== undefined
            ? { archived_at: dto.archived ? new Date().toISOString() : null }
            : {}),
        })
        .where("id", "=", id)
        .execute();
      return trx
        .selectFrom("ai_knowledge_entries")
        .select(COLUMNS)
        .where("ai_knowledge_entries.id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }
}
