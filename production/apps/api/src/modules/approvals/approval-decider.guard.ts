import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertCapability } from "../permissions/capability.js";

/**
 * Fase 9 (doc 10 §3): "escalonamento acima do limite" precisa de um decisor real, não
 * qualquer usuário com permissão de escrita comercial (`BusinessWriteGuard` já cobre
 * criar/ler aprovações — decidir é mais restrito).
 *
 * Fase 1 do doc 14: era `profileSlug === "gestor-comercial"` hardcoded, o que tornava o
 * catálogo de perfis decorativo (criar um perfil "Gestor Regional" novo não dava direito de
 * decidir nada). Agora lê a capacidade `approvals.decide` de
 * `permission_profiles.capabilities` (migration 0036) — a migração concedeu essa capacidade
 * só ao `gestor-comercial`, então nada muda para as organizações que já rodam, e passa a ser
 * possível conceder a um perfil novo pela tela de perfis.
 */
@Injectable()
export class ApprovalDeciderGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return assertCapability(
      this.db,
      context,
      "approvals.decide",
      "perfil de acesso sem permissão de decidir aprovações",
    );
  }
}
