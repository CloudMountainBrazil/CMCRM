import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../db/db.module.js";
import { KeycloakAdminService } from "../identity/infrastructure/keycloak-admin.service.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
import { UsersTeamsService } from "../users-teams/users-teams.service.js";
import type { BootstrapOrganizationDto } from "./dto/bootstrap-organization.dto.js";

// U+0300-U+036F = marcas diacríticas combinantes (resultado de normalize("NFD") separar
// acento de letra base) — escape unicode explícito, não o caractere literal, por
// robustez de encoding em qualquer editor/terminal que abrir este arquivo depois.
const COMBINING_DIACRITICS = /[̀-ͯ]/g;

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(COMBINING_DIACRITICS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Dona de `organizations` (doc 10 §2 item 3). `bootstrap()` é o único método que precisa
 * do pool privilegiado `KYSELY_BOOTSTRAP_DB` (migration 0003) — todo o resto do módulo lê
 * sob `withTenant()`/`KYSELY_DB` como qualquer outro.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(KYSELY_BOOTSTRAP_DB) private readonly bootstrapDb: Kysely<Database>,
    @Inject(KeycloakAdminService) private readonly keycloakAdmin: KeycloakAdminService,
    @Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService,
    @Inject(PipelinesService) private readonly pipelines: PipelinesService,
  ) {}

  /** Único uso legítimo de leitura fora de `withTenant()`: não existe tenant ainda. */
  async hasAnyOrganization(): Promise<boolean> {
    const row = await this.bootstrapDb.selectFrom("organizations").select("id").limit(1).executeTakeFirst();
    return row !== undefined;
  }

  async findMine(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("organizations")
        .select([
          "id",
          "name",
          "slug",
          "legal_name",
          "tax_id",
          "country",
          "timezone",
          "currency",
          "whatsapp_phone_number_id as whatsappPhoneNumberId",
          "whatsapp_business_account_id as whatsappBusinessAccountId",
          "discount_approval_threshold_percent as discountApprovalThresholdPercent",
          "created_at",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow(),
    );
  }

  /**
   * Fase 5 (doc 10 §3): único ponto real de wiring do WhatsApp Cloud API por organização
   * (BYO, ADR 0007 §10.3 Opção A) — `whatsapp_phone_number_id` é o que o webhook usa para
   * resolver o tenant a partir de um payload real da Meta (migration 0007). Não persiste
   * credencial nenhuma (App Secret/Access Token continuam em env global, achado registrado
   * na migration) — só o identificador técnico que liga esta organização a um número real.
   */
  async updateWhatsappConfig(tenantContext: TenantContext, dto: { whatsappPhoneNumberId?: string; whatsappBusinessAccountId?: string }) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("organizations")
        .set({
          ...(dto.whatsappPhoneNumberId !== undefined ? { whatsapp_phone_number_id: dto.whatsappPhoneNumberId } : {}),
          ...(dto.whatsappBusinessAccountId !== undefined ? { whatsapp_business_account_id: dto.whatsappBusinessAccountId } : {}),
        })
        .where("id", "=", tenantContext.organizationId)
        .execute();
      return trx
        .selectFrom("organizations")
        .select(["id", "whatsapp_phone_number_id as whatsappPhoneNumberId", "whatsapp_business_account_id as whatsappBusinessAccountId"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Fase 9 (doc 10 §3/§6): limite real de desconto sem escalonamento (acima disto,
   * `ProposalsService.submitForSending` exige aprovação real do módulo `approvals`) — sem
   * regra pronta no Spike 5 nem número específico no doc 07 §2.19, decisão desta fase:
   * configurável por organização (não um valor fixo sem lastro no código), só editável pelo
   * Administrador da Organização (`OrgAdminGuard`, mesmo padrão de `updateWhatsappConfig`).
   */
  async updateApprovalSettings(tenantContext: TenantContext, dto: { discountApprovalThresholdPercent: number }) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("organizations")
        .set({ discount_approval_threshold_percent: dto.discountApprovalThresholdPercent })
        .where("id", "=", tenantContext.organizationId)
        .execute();
      return trx
        .selectFrom("organizations")
        .select(["id", "discount_approval_threshold_percent as discountApprovalThresholdPercent"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * "Um tenant novo criado do zero pela UI de Setup real persiste no Postgres" (doc 10 §3,
   * critério de validação da Fase 1). Ordem deliberada (doc 10 §6): Keycloak primeiro
   * (`ensure*` idempotente — reexecutar em caso de falha parcial reaproveita o que já
   * existe), Postgres depois, numa única transação no pool `cmcrm_bootstrap`. Sem Temporal:
   * é uma requisição síncrona de instalação única, não um job longo (doc 10 §2 item 6 só
   * exige Temporal para execução longa).
   */
  async bootstrap(dto: BootstrapOrganizationDto) {
    const organizationId = randomUUID();
    const slug = `${slugify(dto.organization.nomeExibicao)}-${organizationId.slice(0, 8)}`;
    const emailDomain = dto.admin.email.split("@")[1];
    if (!emailDomain) throw new ConflictException("e-mail do administrador inválido");

    const keycloakInternalOrgId = await this.keycloakAdmin.ensureOrganization({
      name: dto.organization.nomeExibicao,
      alias: organizationId,
      domains: [{ name: emailDomain, verified: false }],
    });

    // Achado real desta fase (doc 10 §6): o perfil de usuário deste realm exige `lastName`
    // — mandar só `firstName` com o nome completo inteiro faz o Keycloak disparar o
    // required action "Update Account Information" no primeiro login (campo obrigatório
    // ausente), interrompendo o fluxo OIDC antes de chegar no app. `nomeCompleto` é um
    // único campo no wizard (doc 08); split ingênuo no primeiro espaço é suficiente aqui —
    // não há formulário de nome/sobrenome separado para religar.
    const [firstName, ...rest] = dto.admin.nomeCompleto.trim().split(/\s+/);
    const lastName = rest.length > 0 ? rest.join(" ") : firstName;

    const keycloakUserId = await this.keycloakAdmin.ensureUser({
      username: dto.admin.email,
      email: dto.admin.email,
      enabled: true,
      emailVerified: true,
      firstName,
      lastName,
      credentials: [{ type: "password", value: dto.admin.senha, temporary: false }],
    });
    await this.keycloakAdmin.addOrganizationMember(keycloakInternalOrgId, keycloakUserId);

    const teamNames = dto.teams.map((t) => t.nome);

    return withTenant(this.bootstrapDb, { organizationId }, async (trx) => {
      await trx
        .insertInto("organizations")
        .values({
          id: organizationId,
          name: dto.organization.nomeExibicao,
          slug,
          legal_name: dto.organization.razaoSocial,
          tax_id: dto.organization.cnpj,
          country: dto.organization.pais,
          timezone: dto.organization.fusoHorario,
          currency: dto.organization.moeda,
        })
        .execute();

      await this.usersTeams.insertAdminUser(trx, { organizationId, email: dto.admin.email, name: dto.admin.nomeCompleto });
      await this.usersTeams.insertTeams(trx, organizationId, teamNames);
      // Fase 3 (doc 10 §6): todo tenant novo já nasce com o funil de vendas pronto — sem
      // isso, Oportunidades ficaria vazia até um passo manual de setup que não existe em
      // nenhum wireframe (doc 04/05 nunca desenharam "criar pipeline" como etapa do wizard).
      await this.pipelines.seedDefaultPipeline(trx, organizationId);

      return { organizationId, slug };
    });
  }
}
