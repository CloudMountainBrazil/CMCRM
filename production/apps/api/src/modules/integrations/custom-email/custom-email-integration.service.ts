import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { decryptSecret, encryptSecret } from "../shared/token-crypto.js";
import { CustomEmailConnectionError, testCustomEmailConnection } from "./custom-email-client.js";
import type { CustomEmailConnectionDto } from "./dto/custom-email-connection.dto.js";

export interface CustomEmailConnectionSummary {
  status: string;
  username: string | null;
  imapHost: string | null;
  imapPort: number | null;
  smtpHost: string | null;
  smtpPort: number | null;
  errorMessage: string | null;
  lastSyncedAt: string | null;
}

const EMPTY_SUMMARY: CustomEmailConnectionSummary = {
  status: "desconectado",
  username: null,
  imapHost: null,
  imapPort: null,
  smtpHost: null,
  smtpPort: null,
  errorMessage: null,
  lastSyncedAt: null,
};

/**
 * Dono de `integration_custom_email_connections` (doc 12 Fase 12). Diferente de
 * `IntegrationsService` (Google/Microsoft, OAuth): aqui não há callback público nem
 * watch/subscription — o handshake IMAP/SMTP real (`custom-email-client.ts`) acontece de forma
 * síncrona, dentro do próprio request, antes de qualquer persistência. `password` nunca é lida
 * de volta em texto plano fora desta classe (só `decryptSecret` na hora de a activity de
 * polling/envio precisar autenticar de verdade — Fase 12, tarefas de sincronização).
 *
 * Dois escopos coexistem na mesma tabela (`user_id` null = organização, preenchido = pessoal)
 * — decisão do proprietário do produto ao abrir esta fase. Os métodos "Org" só devem ser
 * chamados atrás de `OrgAdminGuard` (controller); os métodos "Personal" operam sempre sobre o
 * próprio usuário autenticado, nunca recebem um `userId` vindo de fora do token.
 */
@Injectable()
export class CustomEmailIntegrationService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveViewerId(trx: Transaction<Database>, email: string): Promise<string> {
    const user = await trx
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    return user.id;
  }

  private toSummary(row: {
    status: string;
    username: string;
    imap_host: string;
    imap_port: number;
    smtp_host: string;
    smtp_port: number;
    error_message: string | null;
    last_synced_at: Date | null;
  }): CustomEmailConnectionSummary {
    return {
      status: row.status,
      username: row.username,
      imapHost: row.imap_host,
      imapPort: row.imap_port,
      smtpHost: row.smtp_host,
      smtpPort: row.smtp_port,
      errorMessage: row.error_message,
      lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    };
  }

  private async select(
    trx: Transaction<Database>,
    userIdFilter: "is null" | { eq: string },
  ): Promise<CustomEmailConnectionSummary> {
    let query = trx
      .selectFrom("integration_custom_email_connections")
      .select([
        "status",
        "username",
        "imap_host",
        "imap_port",
        "smtp_host",
        "smtp_port",
        "error_message",
        "last_synced_at",
      ]);
    query =
      userIdFilter === "is null"
        ? query.where("user_id", "is", null)
        : query.where("user_id", "=", userIdFilter.eq);
    const row = await query.executeTakeFirst();
    return row ? this.toSummary(row) : EMPTY_SUMMARY;
  }

  private async upsert(
    trx: Transaction<Database>,
    organizationId: string,
    userId: string | null,
    dto: CustomEmailConnectionDto,
  ): Promise<CustomEmailConnectionSummary> {
    const existing = await (userId === null
      ? trx
          .selectFrom("integration_custom_email_connections")
          .select("id")
          .where("user_id", "is", null)
          .executeTakeFirst()
      : trx
          .selectFrom("integration_custom_email_connections")
          .select("id")
          .where("user_id", "=", userId)
          .executeTakeFirst());

    const values = {
      imap_host: dto.imapHost,
      imap_port: dto.imapPort,
      imap_use_tls: dto.imapUseTls,
      smtp_host: dto.smtpHost,
      smtp_port: dto.smtpPort,
      smtp_use_tls: dto.smtpUseTls,
      username: dto.username,
      password_encrypted: encryptSecret(dto.password),
      status: "conectado",
      error_message: null,
    };

    if (existing) {
      await trx
        .updateTable("integration_custom_email_connections")
        .set(values)
        .where("id", "=", existing.id)
        .execute();
    } else {
      await trx
        .insertInto("integration_custom_email_connections")
        .values({ id: randomUUID(), organization_id: organizationId, user_id: userId, ...values })
        .execute();
    }
    return this.select(trx, userId === null ? "is null" : { eq: userId });
  }

  async getOrgConnection(tenantContext: TenantContext): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, (trx) => this.select(trx, "is null"));
  }

  async saveOrgConnection(
    tenantContext: TenantContext,
    dto: CustomEmailConnectionDto,
  ): Promise<CustomEmailConnectionSummary> {
    await this.testOrThrow(dto);
    return withTenant(this.db, tenantContext, (trx) =>
      this.upsert(trx, tenantContext.organizationId, null, dto),
    );
  }

  async disconnectOrg(tenantContext: TenantContext): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const deleted = await trx
        .deleteFrom("integration_custom_email_connections")
        .where("user_id", "is", null)
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) === 0)
        throw new NotFoundException("conexão da organização não configurada");
      return EMPTY_SUMMARY;
    });
  }

  async getPersonalConnection(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const userId = await this.resolveViewerId(trx, viewerEmail);
      return this.select(trx, { eq: userId });
    });
  }

  async savePersonalConnection(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CustomEmailConnectionDto,
  ): Promise<CustomEmailConnectionSummary> {
    await this.testOrThrow(dto);
    return withTenant(this.db, tenantContext, async (trx) => {
      const userId = await this.resolveViewerId(trx, viewerEmail);
      return this.upsert(trx, tenantContext.organizationId, userId, dto);
    });
  }

  async disconnectPersonal(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const userId = await this.resolveViewerId(trx, viewerEmail);
      const deleted = await trx
        .deleteFrom("integration_custom_email_connections")
        .where("user_id", "=", userId)
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) === 0)
        throw new NotFoundException("conexão pessoal não configurada");
      return EMPTY_SUMMARY;
    });
  }

  /** Usado pela activity de polling (Fase 12) para autenticar de verdade contra o IMAP/SMTP real. */
  static decryptPassword(passwordEncrypted: string): string {
    return decryptSecret(passwordEncrypted);
  }

  /**
   * Usado só internamente por `CommunicationsService.sendMessage()` (canal 'email') — nunca
   * exposto via HTTP (devolve a senha em texto plano). Regra real: prioriza a conexão PESSOAL
   * do usuário que está respondendo (se ele configurou a própria caixa, a resposta sai por
   * ela); sem conexão pessoal, cai para a conexão compartilhada da organização. `null` quando
   * nenhuma das duas existe — quem chama decide o erro (BadRequestException real, nunca um
   * envio silencioso fingido).
   */
  async resolveSendableConnection(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{
    smtpHost: string;
    smtpPort: number;
    smtpUseTls: boolean;
    username: string;
    password: string;
  } | null> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const userId = await this.resolveViewerId(trx, viewerEmail);
      const personal = await trx
        .selectFrom("integration_custom_email_connections")
        .select(["smtp_host", "smtp_port", "smtp_use_tls", "username", "password_encrypted"])
        .where("user_id", "=", userId)
        .executeTakeFirst();
      const row =
        personal ??
        (await trx
          .selectFrom("integration_custom_email_connections")
          .select(["smtp_host", "smtp_port", "smtp_use_tls", "username", "password_encrypted"])
          .where("user_id", "is", null)
          .executeTakeFirst());
      if (!row) return null;
      return {
        smtpHost: row.smtp_host,
        smtpPort: row.smtp_port,
        smtpUseTls: row.smtp_use_tls,
        username: row.username,
        password: decryptSecret(row.password_encrypted),
      };
    });
  }

  private async testOrThrow(dto: CustomEmailConnectionDto): Promise<void> {
    try {
      await testCustomEmailConnection(dto);
    } catch (err) {
      if (err instanceof CustomEmailConnectionError) {
        throw new BadRequestException(
          `Falha ao testar conexão ${err.channel.toUpperCase()}: ${err.message}`,
        );
      }
      throw new BadRequestException(
        err instanceof Error ? err.message : "Falha ao testar a conexão de e-mail.",
      );
    }
  }
}
