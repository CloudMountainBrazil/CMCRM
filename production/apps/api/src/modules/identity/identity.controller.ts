import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthClaims } from "./infrastructure/auth-claims.decorator.js";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";
import { JwtAuthGuard } from "./infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "./infrastructure/tenant-context.decorator.js";

/**
 * `GET /session` — o `GET /me` deste produto. É a rota que o front chama ao carregar a página
 * para decidir se há sessão, e por isso ela é um dos lugares que "decidem autenticação".
 *
 * Prova de ponta a ponta da Fase 0 (doc 10 §3): token real → `JwtAuthGuard` → `withTenant()` →
 * RLS real do Postgres. A F4 trocou a primeira etapa (o token agora é emitido e conferido por
 * `SessionTokenService`, não mais pelo JWKS do realm) e não mexeu em nenhuma das outras.
 *
 * **O gate de senha desta rota é o do guard, e não um segundo caminho.** Nos outros dois produtos
 * o `GET /me` resolvia a sessão POR CONTA PRÓPRIA, fora do middleware, e foi exatamente por isso
 * que ficou sem o gate até a F1/F2. Aqui não existe esse desvio: `@UseGuards(JwtAuthGuard)` é o
 * único caminho, e o guard já recusa com `PASSWORD_CHANGE_REQUIRED`. Procurar o equivalente antes
 * de inventar um segundo gate foi o item 5 do prompt da F4 — o equivalente é o guard.
 */
@ApiTags("identity")
@Controller("session")
export class IdentityController {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Sessão real: claims do token + organização/usuário lidos do Postgres sob RLS",
  })
  async getSession(
    @TenantCtx() tenantContext: TenantContext,
    @AuthClaims() claims: CmcrmTokenClaims,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // `email_signature_template` (migration 0034) exposto aqui, não só em `GET
      // /organizations/me`: é a assinatura de e-mail padrão da organização, precisa estar
      // disponível assim que a sessão carrega para o compose montar o rodapé, sem round
      // trip extra.
      const organization = await trx
        .selectFrom("organizations")
        .select(["id", "name", "slug", "email_signature_template as emailSignatureTemplate"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirst();

      const email = claims.email ?? claims.preferred_username;
      const user = email
        ? await trx
            .selectFrom("users")
            .select(["id", "email", "name", "role", "status", "phone", "job_title as jobTitle"])
            .where("email", "=", email)
            .executeTakeFirst()
        : undefined;

      // Fase 1 (doc 10 §3): flip real de "convite-pendente" -> "ativo" no primeiro login
      // bem sucedido. F4: quem chega aqui com convite pendente já trocou a senha temporária
      // (o guard não deixaria passar antes disso), então "primeiro login bem sucedido"
      // continua querendo dizer exatamente o que dizia — inline aqui (não em users-teams) porque é a MESMA transação/query
      // que já carrega o usuário para a sessão, e importar UsersTeamsModule aqui criaria um
      // ciclo (users-teams já importa identity, para JwtAuthGuard). Idempotente.
      if (user && user.status === "convite-pendente") {
        await trx.updateTable("users").set({ status: "ativo" }).where("id", "=", user.id).execute();
        user.status = "ativo";
      }

      // Prova explícita do critério de validação da Fase 0: "uma query trivial (SELECT 1)
      // rodando sob RLS de um tenant real" — não simulada, executada na mesma transação
      // com o contexto de tenant já setado por withTenant().
      const selectOne = await sql<{ ok: number }>`select 1 as ok`.execute(trx);

      return {
        tokenClaims: { sub: claims.sub, org_id: claims.org_id, email, iss: claims.iss },
        tenantContext,
        organization: organization ?? null,
        user: user ?? null,
        rlsProbe: { selectOne: selectOne.rows[0]?.ok ?? null },
      };
    });
  }
}
