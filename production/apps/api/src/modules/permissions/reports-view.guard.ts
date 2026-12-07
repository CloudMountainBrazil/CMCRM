import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertCapability } from "./capability.js";

/**
 * Guard NOVO da Fase 1 (doc 14 §2). `analytics` e `report-definitions` nunca tiveram
 * fronteira de permissão nenhuma além do JWT — qualquer usuário autenticado via todos os
 * relatórios da organização, embora o catálogo do doc 01 §13.3/§13.5 diga "Relatórios: sem
 * acesso" para dois dos quatro perfis do catálogo original (o Diretor veio depois; hoje são 5).
 *
 * A migration 0036 concedeu `reports.view` aos QUATRO perfis de sistema de propósito: ligar o
 * enforcement E restringir os perfis existentes no mesmo passo tiraria, sem aviso, acesso de
 * usuários reais em organizações que já rodam. Quem quiser restringir agora tem onde: a tela
 * de perfis. E um perfil NOVO criado sem esta capacidade recebe 403 de verdade — que é o que
 * torna "perfil editável" uma promessa real e não decoração.
 */
@Injectable()
export class ReportsViewGuard implements CanActivate {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return assertCapability(
      this.db,
      context,
      "reports.view",
      "perfil de acesso sem permissão de ver relatórios",
    );
  }
}
