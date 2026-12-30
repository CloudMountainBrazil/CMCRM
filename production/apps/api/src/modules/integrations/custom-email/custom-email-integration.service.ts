import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../../db/db.module.js";
import { decryptSecret, encryptSecret } from "integrations-security";
import { RateLimitBucketStore } from "../../shared/rate-limit-bucket-store.js";
import {
  CustomEmailConnectionError,
  describeError,
  testSmtpConnection,
} from "./custom-email-client.js";
import { enviarPelaOrganizacao, lerServidorDeEnvio } from "./envio-organizacao.js";
import type { OrganizationSmtpDto } from "./dto/custom-email-connection.dto.js";

export interface CustomEmailConnectionSummary {
  status: string;
  username: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUseTls: boolean | null;
  errorMessage: string | null;
}

const EMPTY_SUMMARY: CustomEmailConnectionSummary = {
  status: "desconectado",
  username: null,
  smtpHost: null,
  smtpPort: null,
  smtpUseTls: null,
  errorMessage: null,
};

const JANELA_DO_TESTE_MS = 10 * 60_000;
const MAX_TESTES_NA_JANELA = 5;

/**
 * O servidor de envio (SMTP) da organização: a linha `user_id is null` de
 * `integration_custom_email_connections`. O CMCRM não tem mais caixa pessoal (R1-02); quem envia
 * por aqui são o aviso de marco, o resumo diário, a automação, a recuperação de senha e o convite.
 * A senha nunca sai desta camada em texto claro.
 */
@Injectable()
export class CustomEmailIntegrationService {
  private readonly limiteDeTeste = new RateLimitBucketStore();

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async select(trx: Transaction<Database>): Promise<CustomEmailConnectionSummary> {
    const row = await trx
      .selectFrom("integration_custom_email_connections")
      .select(["status", "username", "smtp_host", "smtp_port", "smtp_use_tls", "error_message"])
      .where("user_id", "is", null)
      .executeTakeFirst();
    if (!row) return EMPTY_SUMMARY;
    return {
      status: row.status,
      username: row.username,
      smtpHost: row.smtp_host,
      smtpPort: row.smtp_port,
      smtpUseTls: row.smtp_use_tls,
      errorMessage: row.error_message,
    };
  }

  getOrgConnection(tenantContext: TenantContext): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, (trx) => this.select(trx));
  }

  async saveOrgConnection(
    tenantContext: TenantContext,
    dto: OrganizationSmtpDto,
  ): Promise<CustomEmailConnectionSummary> {
    const atual = await lerServidorDeEnvio(this.db, tenantContext.organizationId);
    let senha = dto.password;
    if (!senha) {
      // A senha guardada só vale para o MESMO destino: senão, bastaria apontar o servidor para
      // outro lugar para receber a senha que a tela nunca mostra.
      const mesmoDestino =
        atual &&
        atual.smtp_host === dto.smtpHost &&
        atual.smtp_port === dto.smtpPort &&
        atual.smtp_use_tls === dto.smtpUseTls &&
        atual.username === dto.username;
      if (!mesmoDestino) {
        throw new BadRequestException(
          "Digite a senha. Ela é pedida de novo quando o servidor, a porta, a segurança ou o usuário mudam.",
        );
      }
      senha = decryptSecret(atual.password_encrypted);
    }
    try {
      await testSmtpConnection({ ...dto, password: senha });
    } catch (err) {
      const motivo =
        err instanceof CustomEmailConnectionError ? err.message : "não foi possível conectar.";
      throw new BadRequestException(`O servidor de envio não respondeu como esperado: ${motivo}`);
    }

    const valores = {
      smtp_host: dto.smtpHost,
      smtp_port: dto.smtpPort,
      smtp_use_tls: dto.smtpUseTls,
      username: dto.username,
      password_encrypted: encryptSecret(senha),
      status: "conectado",
      error_message: null,
    };
    return withTenant(this.db, tenantContext, async (trx) => {
      const existente = await trx
        .selectFrom("integration_custom_email_connections")
        .select("id")
        .where("user_id", "is", null)
        .executeTakeFirst();
      if (existente) {
        await trx
          .updateTable("integration_custom_email_connections")
          .set(valores)
          .where("id", "=", existente.id)
          .execute();
      } else {
        await trx
          .insertInto("integration_custom_email_connections")
          .values({
            id: randomUUID(),
            organization_id: tenantContext.organizationId,
            user_id: null,
            imap_host: null,
            imap_port: null,
            ...valores,
          })
          .execute();
      }
      return this.select(trx);
    });
  }

  /** Manda um e-mail de teste para quem está configurando. */
  async testOrgConnection(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<{ enviadoPara: string }> {
    this.limiteDeTeste.consume(
      `smtp-teste:${tenantContext.organizationId}`,
      JANELA_DO_TESTE_MS,
      MAX_TESTES_NA_JANELA,
      "muitos testes de envio em pouco tempo",
    );
    const servidor = await lerServidorDeEnvio(this.db, tenantContext.organizationId);
    if (!servidor) {
      throw new BadRequestException("Salve o servidor de envio antes de testar.");
    }
    const texto = "Este é um e-mail de teste do CMCRM. O servidor de envio está funcionando.";
    try {
      await enviarPelaOrganizacao(servidor, {
        to: viewerEmail,
        subject: "Teste de envio — CMCRM",
        text: texto,
        html: `<p>${texto}</p>`,
      });
    } catch (err) {
      throw new BadRequestException(`O e-mail de teste não saiu: ${describeError(err)}`);
    }
    return { enviadoPara: viewerEmail };
  }

  async disconnectOrg(tenantContext: TenantContext): Promise<CustomEmailConnectionSummary> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const deleted = await trx
        .deleteFrom("integration_custom_email_connections")
        .where("user_id", "is", null)
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) === 0) {
        throw new NotFoundException("servidor de envio não configurado");
      }
      return EMPTY_SUMMARY;
    });
  }
}
