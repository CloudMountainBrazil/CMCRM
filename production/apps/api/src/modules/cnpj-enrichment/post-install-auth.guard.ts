import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { KYSELY_BOOTSTRAP_DB } from "../../db/db.module.js";
import { JwtAuthGuard } from "../identity/infrastructure/jwt-auth.guard.js";

/**
 * CMCRM-P3-002 (Fase 3, segurança — Alto): `POST /cnpj-enrichment/extract` chama a OpenAI de
 * verdade (custo real, doc 12 Fase 15) e era público PARA SEMPRE, não só durante o wizard de
 * Setup (mesma situação de `organizations/bootstrap`, que já ganhou este gate na Fase 14/
 * Gate F — este módulo nunca ganhou o equivalente). Público SOMENTE enquanto nenhuma
 * organização existir (mesma checagem de `OrganizationsService.hasAnyOrganization()`,
 * reimplementada aqui em vez de importada para não criar dependência circular —
 * `OrganizationsService` já importa `CnpjEnrichmentService`); a partir da primeira
 * organização (instalação já em uso), delega à verificação real de `JwtAuthGuard`.
 */
@Injectable()
export class PostInstallAuthGuard implements CanActivate {
  constructor(
    @Inject(KYSELY_BOOTSTRAP_DB) private readonly bootstrapDb: Kysely<Database>,
    // Achado BLOQUEANTE da revisão adversarial (Fase 3): sem `@Inject()` explícito aqui, a
    // API roda sob `tsx`/esbuild em runtime real (NUNCA emite `design:paramtypes`, ao
    // contrário do Vitest+SWC usado nos testes, que tem `decoratorMetadata` ligado) --
    // `this.jwtAuthGuard` ficava `undefined` em produção/dev real, e todo POST /extract
    // (autenticado ou não, uma vez existindo organização) quebrava com 500. Mesma
    // convenção já documentada no repo (doc 10 §6 item 1: `@Inject()` explícito em todo
    // construtor Nest) -- este era o único construtor do código-base que a violava.
    // [Fase6] teste deliberado (item 8): reintroduz a 2ª regressão real do CMCRM-P3-002
    // (Fase 3) -- @Inject() removido de propósito para provar o fluxo de error tracking
    // ponta a ponta. Revertido no próximo commit.
    private readonly jwtAuthGuard: JwtAuthGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const row = await this.bootstrapDb
      .selectFrom("organizations")
      .select("id")
      .limit(1)
      .executeTakeFirst();
    if (row === undefined) return true;
    return this.jwtAuthGuard.canActivate(context);
  }
}
