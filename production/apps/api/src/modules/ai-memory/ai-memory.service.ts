import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateMemoryEntryDto } from "./dto/create-memory-entry.dto.js";

const COLUMNS = [
  "ai_memory_entries.id",
  "ai_memory_entries.scope_type as scopeType",
  "ai_memory_entries.scope_id as scopeId",
  "ai_memory_entries.content",
  "ai_memory_entries.source",
  "ai_memory_entries.evidence",
  "ai_memory_entries.confidence",
  "ai_memory_entries.valid_until as validUntil",
  "ai_memory_entries.version",
  "ai_memory_entries.superseded_by as supersededBy",
  "ai_memory_entries.archived_at as archivedAt",
  "ai_memory_entries.created_by_user_id as createdByUserId",
  "ai_memory_entries.created_at as createdAt",
] as const;

/**
 * Dona de `ai_memory_entries` (doc 10 §2 item 3, Fase 10) — memória versionada com fonte/
 * evidência/validade (doc 01 §8.7): "entradas versionadas, fonte e evidência, data de
 * validade quando aplicável, possibilidade de corrigir/arquivar, aprendizado automático só
 * com política, conhecimento corporativo exige curadoria, memória de um tenant nunca
 * alimenta outro" — o último item já é garantido estruturalmente por `withTenant()`/RLS,
 * igual a toda outra tabela de negócio. `scope_type='lead'` é uma extensão pragmática dos 4
 * exemplos do doc (ver migration 0012) para o caso de uso real desta fase (agente aprendendo
 * sobre um lead ainda não convertido).
 */
@Injectable()
export class AiMemoryService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveActorId(trx: Transaction<Database>, email: string): Promise<string | null> {
    const user = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirst();
    return user?.id ?? null;
  }

  async list(
    tenantContext: TenantContext,
    filter: { scopeType?: string; scopeId?: string; includeArchived?: boolean } = {},
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx.selectFrom("ai_memory_entries").select(COLUMNS);
      if (filter.scopeType)
        builder = builder.where("ai_memory_entries.scope_type", "=", filter.scopeType);
      if (filter.scopeId)
        builder = builder.where("ai_memory_entries.scope_id", "=", filter.scopeId);
      if (!filter.includeArchived)
        builder = builder.where("ai_memory_entries.archived_at", "is", null);
      return builder.orderBy("ai_memory_entries.created_at", "desc").limit(300).execute();
    });
  }

  /** Consumido por `ai-agents` para grounding real (memória do escopo do alvo, não arquivada, dentro da validade). */
  async findActiveForScope(
    tenantContext: TenantContext,
    scopeType: string,
    scopeId: string | null,
    limit = 5,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("ai_memory_entries")
        .select(COLUMNS)
        .where("ai_memory_entries.scope_type", "=", scopeType)
        .where("ai_memory_entries.archived_at", "is", null)
        .where((eb) =>
          eb.or([
            eb("ai_memory_entries.valid_until", "is", null),
            eb("ai_memory_entries.valid_until", ">", new Date()),
          ]),
        );
      builder = scopeId
        ? builder.where("ai_memory_entries.scope_id", "=", scopeId)
        : builder.where("ai_memory_entries.scope_id", "is", null);
      return builder.orderBy("ai_memory_entries.created_at", "desc").limit(limit).execute();
    });
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateMemoryEntryDto) {
    if (dto.scopeType === "corporativa" && dto.scopeId) {
      throw new BadRequestException("memória corporativa não tem scopeId");
    }
    if (dto.scopeType !== "corporativa" && !dto.scopeId) {
      throw new BadRequestException("scopeId obrigatório para este escopo de memória");
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const actorId = await this.resolveActorId(trx, viewerEmail);
      let version = 1;

      if (dto.supersedesId) {
        const previous = await trx
          .selectFrom("ai_memory_entries")
          .select(["id", "version"])
          .where("id", "=", dto.supersedesId)
          .executeTakeFirst();
        if (!previous) throw new BadRequestException("memória anterior (supersedesId) inválida");
        version = previous.version + 1;
      }

      const inserted = await trx
        .insertInto("ai_memory_entries")
        .values({
          organization_id: tenantContext.organizationId,
          scope_type: dto.scopeType,
          scope_id: dto.scopeId ?? null,
          content: dto.content,
          source: dto.source,
          evidence: dto.evidence ?? null,
          confidence: dto.confidence !== undefined ? String(dto.confidence) : null,
          valid_until: dto.validUntil ?? null,
          version,
          created_by_user_id: actorId,
        })
        .returning(COLUMNS)
        .executeTakeFirstOrThrow();

      if (dto.supersedesId) {
        await trx
          .updateTable("ai_memory_entries")
          .set({ superseded_by: inserted.id })
          .where("id", "=", dto.supersedesId)
          .execute();
      }

      return inserted;
    });
  }

  async archive(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("ai_memory_entries")
        .select(["id"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("memória não encontrada");
      await trx
        .updateTable("ai_memory_entries")
        .set({ archived_at: new Date().toISOString() })
        .where("id", "=", id)
        .execute();
      return trx
        .selectFrom("ai_memory_entries")
        .select(COLUMNS)
        .where("ai_memory_entries.id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }
}
