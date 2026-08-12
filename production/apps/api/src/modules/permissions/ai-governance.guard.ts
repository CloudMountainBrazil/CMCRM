import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertCapability } from "./capability.js";

/**
 * Governança de IA (configurar agentes/autonomia/memória, ver trace e custo de execução).
 * Era `profileSlug === "gestor-comercial"` hardcoded; passa a ler `ai.governance` de
 * `permission_profiles.capabilities` (migration 0036, Fase 1 do doc 14) — a migração deu essa
 * capacidade só ao `gestor-comercial`, preservando o comportamento anterior.
 */
@Injectable()
export class AiGovernanceGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return assertCapability(
      this.db,
      context,
      "ai.governance",
      "perfil de acesso sem permissão de governança de IA",
    );
  }
}
