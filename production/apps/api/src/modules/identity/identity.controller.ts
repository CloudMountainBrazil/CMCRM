import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthClaims } from "./infrastructure/auth-claims.decorator.js";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";
import { JwtAuthGuard } from "./infrastructure/jwt-auth.guard.js";
import { TenantCtx } from "./infrastructure/tenant-context.decorator.js";
import { CAPABILITY_KEYS } from "../permissions/capability.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import { lerConfigDoAmbiente } from "../cmiam-login/cmiam-login.config.js";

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
    const session = await withTenant(this.db, tenantContext, async (trx) => {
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
            .leftJoin(
              "permission_profiles",
              "permission_profiles.id",
              "users.permission_profile_id",
            )
            .select([
              "users.id",
              "users.email",
              "users.name",
              "users.role",
              "users.status",
              "users.phone",
              "users.job_title as jobTitle",
              "permission_profiles.capabilities as profileCapabilities",
              "permission_profiles.slug as profileSlug",
            ])
            .where("users.email", "=", email)
            .executeTakeFirst()
        : undefined;

      /**
       * CMCRM-018 (QA F2, U-CRMA-18): até aqui a sessão devolvia só `role` — o catálogo de
       * capacidades (`capability.ts`) existia e já era imposto de verdade pelos guards
       * (`BusinessWriteGuard`, `OrgAdminGuard`, `approval-decider.guard.ts`...), mas nada no
       * front sabia QUAIS capacidades o usuário logado tem, então nenhum menu/botão se
       * condicionava — só o 403 do servidor, depois do clique. Mesma regra de
       * `hasCapability`/`assertCapability`: `org_admin` tem TODAS (papel estrutural, nunca
       * precisou de `permission_profile_id`); qualquer outro usa as capacidades do próprio
       * perfil, ou nenhuma se não tiver perfil atribuído.
       */
      const capabilities: readonly string[] = user
        ? user.role === "org_admin"
          ? CAPABILITY_KEYS
          : Array.isArray(user.profileCapabilities)
            ? user.profileCapabilities
            : []
        : [];

      // Fase 1 (doc 10 §3): flip real de "convite-pendente" -> "ativo" no primeiro login
      // bem sucedido. F4: quem chega aqui com convite pendente já trocou a senha temporária
      // (o guard não deixaria passar antes disso), então "primeiro login bem sucedido"
      // continua querendo dizer exatamente o que dizia — inline aqui (não em users-teams) porque é a MESMA transação/query
      // que já carrega o usuário para a sessão, e importar UsersTeamsModule aqui criaria um
      // ciclo (users-teams já importa identity, para JwtAuthGuard). Idempotente.
      if (user && user.status === "convite-pendente") {
        // Não reativa quem foi desativado entre a leitura e este update.
        const ativado = await trx
          .updateTable("users")
          .set({ status: "ativo" })
          .where("id", "=", user.id)
          .where("status", "=", "convite-pendente")
          .returning("status")
          .executeTakeFirst();
        const atual =
          ativado ??
          (await trx
            .selectFrom("users")
            .select("status")
            .where("id", "=", user.id)
            .executeTakeFirstOrThrow());
        user.status = atual.status;
      }

      // Prova explícita do critério de validação da Fase 0: "uma query trivial (SELECT 1)
      // rodando sob RLS de um tenant real" — não simulada, executada na mesma transação
      // com o contexto de tenant já setado por withTenant().
      const selectOne = await sql<{ ok: number }>`select 1 as ok`.execute(trx);

      return {
        tokenClaims: { sub: claims.sub, org_id: claims.org_id, email, iss: claims.iss },
        tenantContext,
        organization: organization ?? null,
        user: user
          ? {
              id: user.id,
              email: user.email,
              name: user.name,
              role: user.role,
              status: user.status,
              phone: user.phone,
              jobTitle: user.jobTitle,
              capabilities,
              // CRM-F (G-02): a fila de oportunidades sem dono é decidida por SLUG de perfil no
              // servidor (perfilPodeAtribuir), não por capacidade — o front precisa do mesmo
              // dado para não chamar o que o servidor vai recusar com 403. null sem perfil.
              profileSlug: user.profileSlug ?? null,
            }
          : null,
        rlsProbe: { selectOne: selectOne.rows[0]?.ok ?? null },
      };
    });

    // F5 do CMIaM — caminho do administrador até a administração do CMIaM. SÓ em `managed` (mesmo
    // predicado do `ManagedModeBlockGuard`: `readIntegrationMode`) e SÓ para `org_admin`; fora disso
    // `null`, e o menu não existe. A URL vem do `CMIAM_ISSUER` (F3), nunca chumbada. Falha ao ler o
    // modo ou a configuração = sem item (nunca um link para um endereço adivinhado).
    //
    // FORA da transação de propósito (CRM2, 02/12/2026): `readIntegrationMode` abre a PRÓPRIA
    // transação em `this.db`, isto é, pede uma SEGUNDA conexão do pool. Chamada de dentro do
    // `withTenant` acima, cada requisição segurava uma conexão (`idle in transaction` logo após o
    // `select 1 as ok`) esperando outra. Com `pool.max` requisições simultâneas todas seguravam uma
    // e nenhuma conseguia a segunda: o pool esgotava para sempre (demo, 02/12/2026, 10 conexões
    // presas por 2h03, toda a API pendurada).
    const cmiamAdminUrl =
      session.user?.role === "org_admin"
        ? await this.cmiamAdminUrl(tenantContext.organizationId)
        : null;
    return { ...session, cmiamAdminUrl };
  }

  private async cmiamAdminUrl(organizationId: string): Promise<string | null> {
    try {
      const mode = await readIntegrationMode(this.db, organizationId);
      const issuer = mode === "managed" ? lerConfigDoAmbiente()?.issuer : undefined;
      return issuer ? `${issuer}/admin?look=cmcrm` : null;
    } catch {
      return null;
    }
  }
}
