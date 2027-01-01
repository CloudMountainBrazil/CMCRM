import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Connection, WorkflowClient, WorkflowFailedError } from "@temporalio/client";
import type { Kysely } from "kysely";
import {
  maskedHintOf,
  resolveCmsaasApiKey,
  withTenant,
  type CmsaasApiKeySource,
  type Database,
  type TenantContext,
} from "db";
import { encryptSecret } from "integrations-security";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { getEffectiveBlockMode, type BlockMode } from "./license-block-mode.js";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, itens 3 a 7 (ADR 0013 §2.3 e §2.4) —
 * o que a área **Administração → Subscrição** precisa do backend.
 *
 * Vive junto de `PlatformOperationsService` (mesmo módulo, mesmo dono de dado) porque é
 * literalmente a mesma fronteira: tudo aqui é dado da INSTALAÇÃO, vindo do CMSaaS, sem
 * `organization_id` e sem RLS — ver a migration 0014 e a 0070 para o raciocínio.
 *
 * A separação que o ADR §2.3 pede não é de tabela, é de **dono do dado**: nome, cidade e logo
 * saem de "Dados e branding" e vêm para cá porque são da instalação (o CMSaaS os assina na
 * licença), não do tenant. "Dados e branding" fica com o que é do tenant.
 */

export interface PlatformMessageDto {
  id: string;
  audience: string;
  body: string;
  receivedAt: string;
  remoteCreatedAt: string | null;
  expiresAt: string | null;
  /** Assinatura Ed25519 do envelope de mensagens conferiu. Ver `verifyMessagesSignature`. */
  signatureOk: boolean;
}

export interface PlatformCommandDto {
  id: string;
  type: string;
  receivedAt: string;
  outcome: string;
  outcomeDetail: string | null;
  ackedAt: string | null;
  ackOk: boolean | null;
  ackError: string | null;
}

export interface CmsaasCredentialDto {
  /** De onde vem a chave que a instalação está usando AGORA — não "se existe uma configurada". */
  source: CmsaasApiKeySource;
  maskedHint: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface ConnectionTestDto {
  ok: boolean;
  httpStatus: number;
  message: string | null;
  /** Qual chave foi usada no teste — o admin precisa saber se testou a do banco ou a do `.env`. */
  source: CmsaasApiKeySource;
}

export interface ForcedHeartbeatDto {
  ok: boolean;
  httpStatus: number;
  licenseVerified: boolean;
  error?: string;
  apiKeySource?: string;
  inbox?: {
    commandsSignatureOk: boolean;
    messagesSignatureOk: boolean;
    comandosRecebidos: number;
    comandosRegistrados: number;
    comandosConfirmados: number;
    mensagensRecebidas: number;
    mensagensNovas: number;
    mensagensNaoVerificadas: number;
    forcamentos: { idLocal: string; tipo: string }[];
  };
  /**
   * Fase 3: o que este heartbeat LEVOU ao CMSaaS, e o que falhou na coleta.
   *
   * Precisa atravessar até a tela porque uma coleta que falha **não** derruba o heartbeat, de
   * propósito — logs e vulnerabilidades são observabilidade, e o heartbeat carrega licença e
   * bloqueio. Sem estes campos, um Loki fora do ar chegaria à Subscrição como um `HTTP 200`
   * indistinguível de sucesso pleno.
   */
  coleta?: {
    logsEnviados: number;
    logsGraves: number;
    logsErro?: string;
    logsAviso?: string;
    findingsEnviados: number;
    scanErro?: string;
    scanDoCache: boolean;
    reenviadoPorComando: boolean;
  };
}

/** IAcache (D17): um item do outbox que o CMSaaS recusou. `actor_ref` (nome legível) NÃO sai daqui. */
export interface IacacheItemMortoDto {
  itemId: string;
  occurredAt: string;
  deadAt: string | null;
  taskType: string;
  provider: string;
  model: string;
  estimatedBilledUsd: string;
  /** Código do motivo devolvido pelo CMSaaS (`unpriceable`, `too_late`, `clock_skew`, ...). */
  reason: string | null;
}

/** IAcache desligado (22/12/2026): só o uso offline antigo que ainda falta prestar ao CMSaaS. */
export interface IacacheStatusDto {
  pendentes: number;
  mortosTotal: number;
  /** Os mais recentes (até 50). */
  mortos: IacacheItemMortoDto[];
}

const TEXTO_RETIDO = "Texto não exibido: a assinatura do CMSaaS não conferiu.";

@Injectable()
export class SubscriptionService {
  private clientPromise: Promise<WorkflowClient> | undefined;
  private connection: Connection | undefined;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /**
   * Mensagens recebidas do CMSaaS. `audience` recorta: `admin_only` só aparece para quem é
   * administrador da organização. O recorte é feito AQUI, no backend — esconder no front seria
   * mandar o texto para o navegador de quem não deve vê-lo (doc 00 §5 regra 3).
   */
  async listMessages(
    tenantContext: TenantContext,
    email: string,
    limit?: number,
  ): Promise<PlatformMessageDto[]> {
    const isOrgAdmin = await this.isOrgAdmin(tenantContext, email);
    let query = this.db
      .selectFrom("platform_messages")
      .selectAll()
      .orderBy("received_at", "desc")
      .limit(Math.min(limit ?? 50, 200));
    if (!isOrgAdmin) query = query.where("audience", "=", "all_users");

    const rows = await query.execute();
    return rows.map((row) => ({
      id: row.id,
      audience: row.audience,
      // LOTE9: o que não conferiu fica guardado, mas o texto e as datas dele não são mostrados.
      body: row.signature_ok ? row.body : TEXTO_RETIDO,
      receivedAt: new Date(row.received_at).toISOString(),
      remoteCreatedAt:
        row.signature_ok && row.remote_created_at
          ? new Date(row.remote_created_at).toISOString()
          : null,
      expiresAt: row.signature_ok && row.expires_at ? new Date(row.expires_at).toISOString() : null,
      signatureOk: row.signature_ok,
    }));
  }

  /**
   * Avisos a exibir no shell, para ESTE usuário, agora. Três recortes, e cada um tem motivo:
   *
   * - `signature_ok` — texto de origem remota só é mostrado a usuário final se o envelope Ed25519
   *   conferiu. Mensagem não verificada não some (a entrega é única, ela está persistida): ela
   *   aparece marcada no histórico da Subscrição, para o administrador julgar.
   * - `expires_at` — o CMSaaS já não entrega mensagem vencida a uma instalação nova, mas uma que
   *   já foi entregue continua aqui para sempre; o vencimento é respeitado na exibição.
   * - `audience` — `admin_only` não vai para o shell de quem não é administrador.
   */
  async listShellNotices(
    tenantContext: TenantContext,
    email: string,
  ): Promise<PlatformMessageDto[]> {
    const isOrgAdmin = await this.isOrgAdmin(tenantContext, email);
    const agora = new Date();
    let query = this.db
      .selectFrom("platform_messages")
      .selectAll()
      .where("signature_ok", "=", true)
      .where((eb) => eb.or([eb("expires_at", "is", null), eb("expires_at", ">", agora)]))
      .orderBy("received_at", "desc")
      .limit(10);
    if (!isOrgAdmin) query = query.where("audience", "=", "all_users");

    const rows = await query.execute();
    return rows.map((row) => ({
      id: row.id,
      audience: row.audience,
      body: row.body,
      receivedAt: new Date(row.received_at).toISOString(),
      remoteCreatedAt: row.remote_created_at ? new Date(row.remote_created_at).toISOString() : null,
      expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      signatureOk: row.signature_ok,
    }));
  }

  /**
   * Mesma resolução de identidade de `OrgAdminGuard`: por E-MAIL, não por `tenantContext.userId`
   * — antes da F4 do doc 17 o `userId` era o `sub` do Keycloak, espaço de id diferente de `users.id`,
   * e comparar por id ali foi um bug real que dava 403 até para o próprio administrador. Aqui a consequência
   * seria inversa e pior: um `admin_only` vazando para quem não é admin.
   */
  private async isOrgAdmin(tenantContext: TenantContext, email: string): Promise<boolean> {
    try {
      return await withTenant(this.db, tenantContext, async (trx) => {
        const usuario = await trx
          .selectFrom("users")
          .select("role")
          .where("email", "=", email)
          .executeTakeFirst();
        return usuario?.role === "org_admin";
      });
    } catch {
      // Fail-closed: erro na checagem nunca vira "é admin" (mesma disciplina do guard).
      return false;
    }
  }

  /** Itens do outbox offline ainda pendentes ou recusados (`dead`). Só leitura, sem `actor_ref`. */
  async getIacache(): Promise<IacacheStatusDto> {
    const [mortos, contagem] = await Promise.all([
      this.db
        .selectFrom("ai_offline_outbox")
        .select([
          "item_id",
          "occurred_at",
          "dead_at",
          "task_type",
          "provider",
          "model",
          "estimated_billed_usd",
          "dead_reason",
        ])
        .where("state", "=", "dead")
        .orderBy("dead_at", "desc")
        .limit(50)
        .execute(),
      this.db
        .selectFrom("ai_offline_outbox")
        .select(["state", (eb) => eb.fn.countAll<string>().as("total")])
        .groupBy("state")
        .execute(),
    ]);
    const total = (estadoDoItem: string) =>
      Number(contagem.find((c) => c.state === estadoDoItem)?.total ?? 0);
    return {
      pendentes: total("pending"),
      mortosTotal: total("dead"),
      mortos: mortos.map((m) => ({
        itemId: m.item_id,
        occurredAt: new Date(m.occurred_at).toISOString(),
        deadAt: m.dead_at ? new Date(m.dead_at).toISOString() : null,
        taskType: m.task_type,
        provider: m.provider,
        model: m.model,
        estimatedBilledUsd: String(m.estimated_billed_usd),
        reason: m.dead_reason,
      })),
    };
  }

  async listCommands(limit = 20): Promise<PlatformCommandDto[]> {
    const rows = await this.db
      .selectFrom("platform_commands")
      .selectAll()
      .orderBy("received_at", "desc")
      .limit(Math.min(limit, 100))
      .execute();
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      receivedAt: new Date(row.received_at).toISOString(),
      outcome: row.outcome,
      outcomeDetail: row.outcome_detail,
      ackedAt: row.acked_at ? new Date(row.acked_at).toISOString() : null,
      ackOk: row.ack_ok,
      ackError: row.ack_error,
    }));
  }

  /** Nunca devolve a chave — só de onde ela vem e os 4 últimos caracteres (padrão de `ai_credentials`). */
  async getCredential(): Promise<CmsaasCredentialDto> {
    const [resolucao, row] = await Promise.all([
      resolveCmsaasApiKey(this.db),
      this.db
        .selectFrom("platform_cmsaas_credential")
        .leftJoin("users", "users.id", "platform_cmsaas_credential.updated_by_user_id")
        .select([
          "platform_cmsaas_credential.updated_at as updatedAt",
          "users.name as updatedByName",
        ])
        .where("platform_cmsaas_credential.id", "=", "singleton")
        .executeTakeFirst(),
    ]);

    return {
      source: resolucao.source,
      maskedHint: resolucao.maskedHint,
      updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  /** O bloqueio em vigor, para a trilha dizer em que situação a chave foi trocada. */
  modoDeBloqueio(): Promise<BlockMode | null> {
    return getEffectiveBlockMode(this.db);
  }

  /**
   * Grava a chave cifrada. Write-only: o ciphertext nunca sai daqui.
   *
   * Sem `withTenant`: a tabela não tem RLS.
   */
  async updateApiKey(tenantContext: TenantContext, apiKey: string): Promise<CmsaasCredentialDto> {
    const chave = apiKey.trim();
    if (chave.length < 8) {
      throw new BadRequestException(
        "chave da API do CMSaaS muito curta para ser real (mínimo 8 caracteres)",
      );
    }

    const valores = {
      api_key_encrypted: encryptSecret(chave),
      masked_hint: maskedHintOf(chave),
      updated_at: new Date().toISOString(),
      // `actorUserId` é o `users.id` real do Postgres, já resolvido pelo `JwtAuthGuard` a
      // partir do e-mail do token — é o campo que as colunas de autoria usam (a Fase 11
      // registrou o tropeço de usar `userId` em `audit_log`, quando ele ainda era o `sub` do Keycloak).
      updated_by_user_id: tenantContext.actorUserId ?? null,
    };

    // Numa só instrução: ler e depois inserir dava erro a um de dois administradores que
    // gravassem a primeira chave ao mesmo tempo.
    await this.db
      .insertInto("platform_cmsaas_credential")
      .values({ id: "singleton", ...valores })
      .onConflict((conflito) => conflito.column("id").doUpdateSet(valores))
      .execute();

    // LOTE11: gravar a chave é o ato de apontar a instalação para uma licença. Sem bloqueio em
    // vigor, a amarração com o `installation_id` anterior cai e vale o da próxima licença aceita.
    await this.db
      .updateTable("platform_installation_status")
      .set({ installation_id: null })
      .where("id", "=", "singleton")
      .where("block_mode", "is", null)
      .execute();

    return this.getCredential();
  }

  /**
   * Testa a conexão de verdade: `GET /heartbeat/license-status` no CMSaaS, com a chave que a
   * instalação está usando agora. É o poll leve que o próprio CMSaaS expõe para isso — não paga o
   * custo de um heartbeat inteiro, e prova credencial + rota + rede.
   *
   * Este caminho roda no processo da **API**. O botão "Forçar heartbeat" roda no **worker**. Ter
   * os dois separados é o que permite provar, sem reiniciar nada, que a troca de chave chegou aos
   * dois processos — que é a prova de fechamento do item 6.
   */
  async testConnection(): Promise<ConnectionTestDto> {
    const { apiKey, source } = await resolveCmsaasApiKey(this.db);
    if (!apiKey) {
      return {
        ok: false,
        httpStatus: 0,
        message: "nenhuma chave configurada (nem no banco, nem no ambiente)",
        source,
      };
    }

    const baseUrl = requireEnv(this.config, "CMSAAS_BASE_URL");
    try {
      const resposta = await fetch(`${baseUrl}/api/heartbeat/license-status`, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      const corpo = (await resposta.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
      };
      return {
        ok: resposta.status === 200 && corpo.success === true,
        httpStatus: resposta.status,
        message: corpo.message ?? null,
        source,
      };
    } catch (erro) {
      return {
        ok: false,
        httpStatus: 0,
        message: `falha de rede ao falar com o CMSaaS: ${erro instanceof Error ? erro.message : String(erro)}`,
        source,
      };
    }
  }

  /**
   * Dispara o heartbeat real AGORA, sem esperar os 1800s do Schedule. `client.execute` (não
   * `start`): é ação administrativa síncrona, o admin espera o resultado — mesmo raciocínio de
   * `BillingTemporalClientService`.
   */
  async forceHeartbeat(): Promise<ForcedHeartbeatDto> {
    const client = await this.getClient();
    try {
      return await client.execute("cmsaasHeartbeatWorkflow", {
        taskQueue: this.config.get<string>("TEMPORAL_TASK_QUEUE") ?? "cmcrm-prod-crm",
        workflowId: `cmsaas-heartbeat-manual-${randomUUID()}`,
        args: [],
      });
    } catch (erro) {
      // Rede fora: o workflow esgota as tentativas. A Activity já gravou a falha; o
      // administrador recebe a frase, não um "erro interno".
      if (!(erro instanceof WorkflowFailedError)) throw erro;
      return {
        ok: false,
        httpStatus: 0,
        licenseVerified: false,
        error: "Não foi possível falar com o CMSaaS: a conexão não respondeu.",
      };
    }
  }

  private async getClient(): Promise<WorkflowClient> {
    if (!this.clientPromise) {
      this.clientPromise = Connection.connect({
        address: this.config.get<string>("TEMPORAL_ADDRESS") ?? "127.0.0.1:7233",
      }).then((connection) => {
        this.connection = connection;
        return new WorkflowClient({
          connection,
          namespace: this.config.get<string>("TEMPORAL_NAMESPACE") ?? "default",
        });
      });
    }
    return this.clientPromise;
  }

  async onModuleDestroy() {
    await this.connection?.close();
  }
}
