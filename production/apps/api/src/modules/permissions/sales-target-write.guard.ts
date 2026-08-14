import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertCapability } from "./capability.js";

/**
 * Cadastro de metas de venda. Era `profileSlug === "executivo-comercial"` hardcoded; passa a
 * ler `sales_targets.write` de `permission_profiles.capabilities` (migration 0036, Fase 1 do
 * doc 14) — a migração deu essa capacidade só ao `executivo-comercial`, preservando o
 * comportamento anterior.
 */
@Injectable()
export class SalesTargetWriteGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return assertCapability(
      this.db,
      context,
      "sales_targets.write",
      "perfil de acesso sem permissão de cadastro de metas",
    );
  }
}
