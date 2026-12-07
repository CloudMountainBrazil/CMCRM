import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CAPABILITY_CATALOG, isCapabilityKey } from "./capability.js";
import type { CreatePermissionProfileDto } from "./dto/create-permission-profile.dto.js";
import type { UpdatePermissionProfileDto } from "./dto/update-permission-profile.dto.js";

/**
 * Fase 1 do doc 14: `permission_profiles` deixou de ser reference data global (migration
 * 0003) e virou dado da organização, com RLS (migration 0036) — todo acesso passa a ir por
 * `withTenant()`, exatamente como qualquer outra tabela de negócio.
 *
 * Os 5 perfis de sistema (`is_system`: executivo, gestor, diretor, pré-vendas e visualizador) podem ser renomeados e ter suas capacidades editadas
 * — é o ponto da fase — mas nunca excluídos, e o `slug` deles é imutável (é a chave que a
 * migration 0036 usou para religar usuários e que os testes/seed usam para se referir a eles
 * sem depender de UUID).
 */
export const SYSTEM_PROFILE_SEEDS = [
  {
    slug: "executivo-comercial",
    name: "Executivo Comercial",
    job_role: "Executivo",
    capabilities: [
      "business.write",
      "reports.view",
      "sales_targets.write",
      "companies.owner.queue",
      "companies.owner.reassign",
    ],
  },
  {
    slug: "gestor-comercial",
    name: "Gestor Comercial",
    job_role: "Gestora",
    capabilities: [
      "business.write",
      "reports.view",
      "ai.governance",
      "approvals.decide",
      "companies.owner.queue",
      "companies.owner.reassign",
    ],
  },
  {
    /**
     * Fase 3 (doc 14 §2, escopo 5) — perfil NOVO, criado junto com a segunda alçada. Sem alguém
     * que possua `approvals.decide.exception`, a faixa de exceção nasceria tão inalcançável
     * quanto o beco sem saída do §4.3 item 5 que ela existe para corrigir: `org_admin` passa
     * sempre por ser papel estrutural, mas depender do administrador da instalação para aprovar
     * desconto comercial é contorno, não modelo de alçada.
     */
    slug: "diretor-comercial",
    name: "Diretor Comercial",
    job_role: "Diretor",
    capabilities: [
      "business.write",
      "reports.view",
      "sales_targets.write",
      "approvals.decide",
      "approvals.decide.exception",
      "companies.owner.queue",
      "companies.owner.reassign",
    ],
  },
  {
    slug: "pre-vendas",
    name: "Pré-vendas",
    job_role: "Pré-vendas",
    capabilities: ["business.write", "reports.view", "companies.owner.reassign"],
  },
  {
    slug: "visualizador",
    name: "Visualizador",
    job_role: null,
    capabilities: ["reports.view"],
  },
] as const;

/** Slug legível e estável a partir do nome — sem acento, sem espaço, sem caractere solto. */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);
}

/** Resultado de `insertCustomProfile`: o perfil criado ou o motivo de não ter criado. */
export type InsertProfileResult =
  | {
      status: "created";
      row: {
        id: string;
        slug: string;
        name: string;
        jobRole: string | null;
        capabilities: unknown;
        isSystem: boolean;
      };
    }
  | { status: "slug_empty" }
  | { status: "slug_conflict" };

/**
 * Cria um perfil PERSONALIZADO (nunca de sistema) dentro de uma transação já aberta: slug gerado do
 * nome, `data_scope='own'` (perfil novo vê só os próprios registros, migration 0122) e colisão de slug devolvida como resultado, nunca como erro 23505.
 *
 * A colisão é detectada duas vezes: por consulta (o caso comum, inclusive com perfil de sistema, que
 * ocupa o mesmo `slug`) e pela violação de `permission_profiles_org_slug_key` (dois pedidos
 * simultâneos com o mesmo nome passam da consulta juntos). Depois de `slug_conflict` por violação a
 * transação está abortada: quem chama deve desistir dela, não seguir usando-a.
 */
export async function insertCustomProfile(
  trx: Transaction<Database>,
  organizationId: string,
  input: { name: string; jobRole: string | null; capabilities: readonly string[] },
): Promise<InsertProfileResult> {
  const slug = slugify(input.name);
  if (!slug) return { status: "slug_empty" };
  const existing = await trx
    .selectFrom("permission_profiles")
    .select("id")
    .where("slug", "=", slug)
    .executeTakeFirst();
  if (existing) return { status: "slug_conflict" };
  try {
    const row = await trx
      .insertInto("permission_profiles")
      .values({
        organization_id: organizationId,
        slug,
        name: input.name,
        job_role: input.jobRole,
        capabilities: JSON.stringify(input.capabilities),
        is_system: false,
        // Explícito (doc 05 §6): perfil novo vê só os próprios registros, sem depender do default.
        data_scope: "own" as const,
      })
      .returning([
        "id",
        "slug",
        "name",
        "job_role as jobRole",
        "capabilities",
        "is_system as isSystem",
      ])
      .executeTakeFirstOrThrow();
    return { status: "created", row };
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "23505") return { status: "slug_conflict" };
    throw error;
  }
}

@Injectable()
export class PermissionProfilesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Catálogo de capacidades REALMENTE aplicadas por um guard (ver `capability.ts`). */
  capabilityCatalog() {
    return CAPABILITY_CATALOG.map((c) => ({ ...c }));
  }

  /**
   * Cria os 5 perfis de sistema da organização (`SYSTEM_PROFILE_SEEDS`). Chamado dentro da transação de bootstrap
   * (`POST /organizations/bootstrap`, pool `cmcrm_bootstrap`) — mesma disciplina de
   * `insertAdminUser`/`insertTeams`: quem abre a transação é o módulo `organizations`, o
   * formato das linhas é responsabilidade deste serviço.
   */
  async insertSystemProfiles(trx: Transaction<Database>, organizationId: string): Promise<void> {
    await trx
      .insertInto("permission_profiles")
      .values(
        SYSTEM_PROFILE_SEEDS.map((seed) => ({
          organization_id: organizationId,
          slug: seed.slug,
          name: seed.name,
          job_role: seed.job_role,
          capabilities: JSON.stringify(seed.capabilities),
          is_system: true,
          // Perfil de sistema nunca restringe: o default do banco (`own`) vale só para o criado depois.
          data_scope: "legacy" as const,
        })),
      )
      .execute();
  }

  async list(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const profiles = await trx
        .selectFrom("permission_profiles")
        .select([
          "id",
          "slug",
          "name",
          "job_role as jobRole",
          "capabilities",
          "is_system as isSystem",
          "created_at as createdAt",
          "updated_at as updatedAt",
        ])
        .orderBy("name")
        .execute();

      // Quantos usuários dependem de cada perfil — a tela precisa disso para explicar por que
      // um perfil não pode ser excluído, em vez de só devolver erro.
      const counts = await trx
        .selectFrom("users")
        .select(["permission_profile_id", (eb) => eb.fn.countAll().as("count")])
        .where("permission_profile_id", "is not", null)
        .where("status", "in", ["ativo", "convite-pendente", "inativo"])
        .groupBy("permission_profile_id")
        .execute();
      const byProfile = new Map(
        counts.map((c) => [c.permission_profile_id as string, Number(c.count)]),
      );

      return profiles.map((p) => ({ ...p, userCount: byProfile.get(p.id) ?? 0 }));
    });
  }

  async findBySlug(tenantContext: TenantContext, slug: string) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx.selectFrom("permission_profiles").selectAll().where("slug", "=", slug).executeTakeFirst(),
    );
  }

  async create(tenantContext: TenantContext, dto: CreatePermissionProfileDto) {
    const capabilities = this.validateCapabilities(dto.capabilities);

    return withTenant(this.db, tenantContext, async (trx) => {
      const created = await insertCustomProfile(trx, tenantContext.organizationId, {
        name: dto.name,
        jobRole: dto.jobRole ?? null,
        capabilities,
      });
      if (created.status === "slug_empty") {
        throw new BadRequestException("nome inválido para gerar identificador de perfil");
      }
      // Sem repetir o nome enviado: a mensagem volta para quem chama e vai a log e tela.
      if (created.status === "slug_conflict") {
        throw new ConflictException("já existe um perfil de acesso com este nome");
      }
      const { row } = created;

      // O trigger de auditoria de `permission_profiles` cobre só UPDATE/DELETE (migration
      // 0036 explica por quê: a transação de bootstrap roda numa role sem GRANT em
      // `audit_log`). Criar um perfil de acesso é ação sensível o suficiente para não ficar
      // fora da trilha — registrada explicitamente aqui, na mesma transação.
      await this.writeAuditEntry(trx, tenantContext, "insert", row.id, {
        old: null,
        new: { slug: row.slug, name: row.name, capabilities },
      });

      return row;
    });
  }

  async update(tenantContext: TenantContext, id: string, dto: UpdatePermissionProfileDto) {
    const capabilities =
      dto.capabilities !== undefined ? this.validateCapabilities(dto.capabilities) : undefined;

    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("permission_profiles")
        .select(["id", "is_system"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("perfil de acesso não encontrado");

      return trx
        .updateTable("permission_profiles")
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.jobRole !== undefined ? { job_role: dto.jobRole } : {}),
          ...(capabilities !== undefined ? { capabilities: JSON.stringify(capabilities) } : {}),
          updated_at: new Date().toISOString(),
        })
        .where("id", "=", id)
        .returning([
          "id",
          "slug",
          "name",
          "job_role as jobRole",
          "capabilities",
          "is_system as isSystem",
        ])
        .executeTakeFirstOrThrow();
    });
  }

  async remove(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("permission_profiles")
        .select(["id", "name", "is_system"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("perfil de acesso não encontrado");
      if (existing.is_system) {
        throw new BadRequestException(
          "perfis de sistema não podem ser excluídos — edite as permissões dele ou crie um perfil novo",
        );
      }

      const inUse = await trx
        .selectFrom("users")
        .select("id")
        .where("permission_profile_id", "=", id)
        .where("status", "!=", "removido")
        .executeTakeFirst();
      if (inUse) {
        throw new ConflictException(
          "perfil em uso por pelo menos um usuário — mova esses usuários para outro perfil antes de excluir",
        );
      }

      await trx.deleteFrom("permission_profiles").where("id", "=", id).execute();
      return { id, deleted: true };
    });
  }

  private validateCapabilities(capabilities: string[]): string[] {
    const unique = [...new Set(capabilities)];
    const invalid = unique.filter((c) => !isCapabilityKey(c));
    if (invalid.length > 0) {
      throw new BadRequestException(`capacidade desconhecida: ${invalid.join(", ")}`);
    }
    return unique;
  }

  private async writeAuditEntry(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    action: string,
    entityId: string,
    changes: unknown,
  ): Promise<void> {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: tenantContext.organizationId,
        actor_user_id: tenantContext.actorUserId ?? null,
        action,
        entity_table: "permission_profiles",
        entity_id: entityId,
        changes: JSON.stringify(changes),
        request_id: tenantContext.requestId ?? null,
        trace_id: tenantContext.traceId ?? null,
      })
      .execute();
  }
}
