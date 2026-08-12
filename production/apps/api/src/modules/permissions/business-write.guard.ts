import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertCapability } from "./capability.js";

/**
 * Escrita de dado comercial (empresas, pessoas, leads, oportunidades, tarefas, atividades,
 * reuniões, documentos, propostas, comunicações). Até a Fase 1 do doc 14 isto era
 * `profileSlug !== "visualizador"` — uma comparação de string com o catálogo fixo, que
 * ignorava qualquer perfil criado pela organização. Agora lê a capacidade `business.write`
 * de `permission_profiles.capabilities` (migration 0036); a migração atribuiu essa
 * capacidade exatamente aos 3 perfis que passavam antes, então o comportamento das
 * organizações existentes é idêntico ao anterior.
 *
 * Roda depois de `JwtAuthGuard` — sempre `@UseGuards(JwtAuthGuard, BusinessWriteGuard)`.
 */
@Injectable()
export class BusinessWriteGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return assertCapability(
      this.db,
      context,
      "business.write",
      "perfil de acesso sem permissão de escrita em dados comerciais",
    );
  }
}
