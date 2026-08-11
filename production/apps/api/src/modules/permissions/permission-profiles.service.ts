import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/**
 * `permission_profiles` é dado de referência global (migration 0003) — nunca escopado por
 * tenant, nunca sob `withTenant()` (não tem `organization_id`, não tem RLS). Os 4 perfis do
 * doc 01 §13.3-13.6 são os mesmos para toda instalação.
 */
@Injectable()
export class PermissionProfilesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list() {
    return this.db.selectFrom("permission_profiles").selectAll().orderBy("name").execute();
  }

  async findById(id: string) {
    return this.db
      .selectFrom("permission_profiles")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
  }

  async findBySlug(slug: string) {
    return this.db
      .selectFrom("permission_profiles")
      .selectAll()
      .where("slug", "=", slug)
      .executeTakeFirst();
  }
}
