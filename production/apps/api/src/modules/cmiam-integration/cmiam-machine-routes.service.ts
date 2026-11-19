import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ERROR_CATALOG,
  MachineRequestError,
  NoticeHandler,
  errorEnvelope,
  parseJsonBody,
  requestFingerprint,
  parseVerifierMaterial,
  requireBatch,
  routeRequiresIdempotencyKey,
  runIdempotent,
  storedVerifierValue,
  successEnvelope,
  SUPPORTED_CONTRACT_VERSIONS,
  VerifierError,
  type VerifierMaterial,
  type AuthenticatedMachineRequest,
  type ErrorCode,
  type MachineRouteId,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { sql, type Kysely, type Transaction } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import {
  CMIAM_SECURITY_EVENTS_NOTICE,
  type SecurityEventsNotice,
} from "../cmiam-contingency/cmiam-security-feed.service.js";
import {
  CMIAM_CONTINGENCY_OPTIONS,
  type ContingencyOptions,
} from "../cmiam-contingency/contingency-options.js";
import { ContingencyPeppers } from "../cmiam-contingency/contingency-peppers.js";
import { alertarAdministradores } from "../cmiam-login/cmiam-auditoria.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";
import { CMIAM_JWKS_INVALIDATION, type CmiamJwksInvalidation } from "./cmiam-jwks-invalidation.js";
import { PgIdempotencyStore } from "./cmiam-machine-store.js";
import { readIntegrationMode } from "./integration-mode.js";
import { revogarSessoesLocaisDeContasGeridas } from "./managed-account.js";

/** Resposta pronta para o transporte: status, corpo (envelope do contrato) e `Retry-After`. */
export interface MachineResponse {
  status: number;
  body: unknown;
  retryAfterSec?: number;
}

/** Rotas implementadas nesta onda (corte F3/F4); o resto responde `ROUTE_NOT_AVAILABLE`. */
export const IMPLEMENTED_ROUTES: readonly MachineRouteId[] = [
  "R01",
  "R08",
  "R14",
  "R15",
  "R16",
  "R17",
  "R18",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Motivo gravado em `user_sessions.revoked_reason` quando R16 derruba as sessões da conta. */
const MOTIVO_VINCULO_REVOGADO = "vinculo-revogado";
const R08_DEFAULT_LIMIT = 200;
const R08_MAX_LIMIT = 500;
const PROTECTION_REFUSALS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "ACTOR_NOT_PRODUCT_ADMIN",
  "LAST_ADMIN_PROTECTED",
]);

const ITEM_MESSAGES: Partial<Record<ErrorCode, string>> = {
  LOCAL_USER_NOT_FOUND: "Conta local inexistente.",
  LOCAL_USER_ALREADY_LINKED: "A conta local já tem vínculo.",
  EXTERNAL_ID_CONFLICT: "O identificador externo já está vinculado a outra conta.",
  USER_TERMINAL: "A conta local está em estado terminal.",
  ACCOUNT_LINK_NOT_FOUND: "A conta não tem vínculo ativo com esta identidade.",
  ACTOR_NOT_PRODUCT_ADMIN: "O autor da ação não é administrador do produto.",
};

/** Ações de R17 sobre o item (`item_result.outcome`); `failed` carrega o `error` do catálogo. */
type R17Outcome = "created" | "updated" | "unchanged";

interface R17Item {
  itemRef: string;
  externalId: string;
  localUserId: string;
  identityEpoch: number;
  /** `undefined` = o item não traz `mfa_required` (não muda o que está gravado). */
  mfaRequired: boolean | undefined;
  verifier: VerifierMaterial | null;
}

/** Item de R17 como chega no corpo. Erro de esquema recusa o LOTE inteiro, antes de qualquer efeito. */
function parseR17Item(raw: Record<string, unknown>): R17Item {
  const allowed = [
    "item_ref",
    "external_id",
    "local_user_id",
    "identity_epoch",
    "mfa_required",
    "verifier",
    "contingency_codes",
  ];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const externalId = raw["external_id"];
  const localUserId = raw["local_user_id"];
  const epoch = raw["identity_epoch"];
  const mfa = raw["mfa_required"];
  const codes = raw["contingency_codes"];
  if (!isUuid(externalId) || !isUuid(localUserId)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 1) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  if (mfa !== undefined && typeof mfa !== "boolean") {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  // Os códigos de contingência (CRM-...) são da F4: o formato é validado, o conteúdo NÃO é gravado.
  if (codes !== undefined && codes !== null && (!Array.isArray(codes) || codes.length > 50)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  let verifier: VerifierMaterial | null = null;
  const rawVerifier = raw["verifier"];
  if (rawVerifier !== undefined && rawVerifier !== null) {
    try {
      verifier = parseVerifierMaterial(rawVerifier);
    } catch (err) {
      if (err instanceof VerifierError) throw new MachineRequestError("VALIDATION_FAILED");
      throw err;
    }
  }
  return {
    itemRef: str(raw["item_ref"]),
    externalId,
    localUserId,
    identityEpoch: epoch,
    mfaRequired: mfa,
    verifier,
  };
}

type Trx = Transaction<Database>;

interface ActorContext {
  organizationId: string;
  adminUserId: string | null;
}

function statusOf(code: ErrorCode): number {
  return ERROR_CATALOG[code].http;
}

function failure(
  code: ErrorCode,
  requestJti: string,
  details: Record<string, unknown> = {},
): MachineResponse {
  return {
    status: statusOf(code),
    body: errorEnvelope(code, "Pedido recusado.", { requestJti, details }),
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function str(value: unknown, max = 128): string {
  if (typeof value !== "string" || value === "" || value.length > max) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return value;
}

/**
 * F3 do CMIaM — as rotas de máquina desta onda (doc 03 §8): R01, R08, R14, R15, R16 e R18. R17 e as
 * demais são F4. A AUTENTICAÇÃO (passos 1–13) já aconteceu quando algo daqui roda; este serviço
 * faz o passo 14 (esquema), o 15 (idempotência, via `runIdempotent` do SDK) e o 16 (negócio).
 *
 * ## Tenant
 * Sempre `req.tenantId`, que veio do token e já foi conferido contra a chave. O corpo nunca
 * define a organização.
 *
 * ## Auditoria
 * Escrita (R15, R16) grava em `audit_log` DENTRO da transação do negócio, com `actor_service =
 * 'cmiam'`, `changes.actor_machine/actor_human`, escopo, `jti`, chave de idempotência, rota e
 * resultado. Recusa de proteção (`ACTOR_NOT_PRODUCT_ADMIN`, `LAST_ADMIN_PROTECTED`) e
 * `IDEMPOTENCY_KEY_REUSED` gravam numa transação separada (a do negócio faz rollback). Nunca
 * entram nome, e-mail, corpo, query nem `Authorization`.
 */
@Injectable()
export class CmiamMachineRoutesService {
  private readonly logger = new Logger("CmiamMachineRoutes");
  private readonly notices = new Map<string, NoticeHandler>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AuthService)
    private readonly auth: Pick<AuthService, "revogarSessoesDoUsuario" | "marcarRevogadas">,
    @Inject(CMIAM_JWKS_INVALIDATION) private readonly jwks: CmiamJwksInvalidation,
    @Inject(ContingencyPeppers) private readonly peppers: ContingencyPeppers,
    @Inject(CMIAM_CONTINGENCY_OPTIONS) private readonly contingencyOptions: ContingencyOptions,
    /** C-1: o aviso R18 `security_events_available` antecipa a consulta de P05. Ausente em teste que não a quer. */
    @Optional()
    @Inject(CMIAM_SECURITY_EVENTS_NOTICE)
    private readonly feed?: SecurityEventsNotice,
  ) {}

  async dispatch(req: AuthenticatedMachineRequest, body: Uint8Array): Promise<MachineResponse> {
    try {
      switch (req.route) {
        case "R01":
          return this.ok(req, await this.r01(req));
        case "R08":
          return this.ok(req, await this.r08(req));
        case "R14":
          return this.ok(req, await this.r14(req, body));
        case "R15":
          return await this.r15(req, body);
        case "R16":
          return await this.r16(req, body);
        case "R17":
          return await this.r17(req, body);
        case "R18":
          return this.ok(req, this.r18(req, body));
        default:
          return failure("ROUTE_NOT_AVAILABLE", req.jti);
      }
    } catch (err) {
      if (err instanceof MachineRequestError) return failure(err.code, req.jti, err.details);
      // Nunca a mensagem: erro de banco pode citar valores.
      const pgCode = (err as { code?: unknown }).code;
      const suffix = typeof pgCode === "string" ? ` [${pgCode}]` : "";
      this.logger.error(
        `falha em ${req.route} (org ${req.tenantId}): ${err instanceof Error ? err.name : "erro"}${suffix}`,
      );
      return failure("INTERNAL_ERROR", req.jti);
    }
  }

  private ok(req: AuthenticatedMachineRequest, result: unknown, replay = false): MachineResponse {
    return {
      status: 200,
      body: successEnvelope(result, { requestJti: req.jti, idempotentReplay: replay }),
    };
  }

  // -------------------------------------------------------------------------------------------
  // R01 — metadados
  // -------------------------------------------------------------------------------------------

  private async r01(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    const [mode, block] = await Promise.all([
      readIntegrationMode(this.db, organizationId),
      getEffectiveBlockMode(this.db),
    ]);
    return {
      product: "cmcrm",
      organization_id: organizationId,
      integration_mode: mode,
      // `getEffectiveBlockMode` é o ÚNICO cálculo de bloqueio da licença (nulo = sem bloqueio).
      product_license_state: block ?? "active",
      supported_contract_versions: [...SUPPORTED_CONTRACT_VERSIONS],
      available_routes: [...IMPLEMENTED_ROUTES],
      server_time: new Date().toISOString(),
    };
  }

  // -------------------------------------------------------------------------------------------
  // R08 — estado das contas
  // -------------------------------------------------------------------------------------------

  private cursorKey(): Buffer {
    const secret = this.config.get<string>("AUTH_JWT_SECRET");
    if (!secret) throw new Error("AUTH_JWT_SECRET ausente");
    return createHmac("sha256", secret).update("cmiam-r08-cursor-v1").digest();
  }

  private signCursor(organizationId: string, afterId: string): string {
    const payload = Buffer.from(JSON.stringify({ o: organizationId, a: afterId })).toString(
      "base64url",
    );
    const mac = createHmac("sha256", this.cursorKey()).update(payload).digest("base64url");
    return `${payload}.${mac}`;
  }

  /** Cursor opaco, assinado pelo produto e preso ao tenant (doc 03 §2). Adulterado ou de outro tenant: `VALIDATION_FAILED`. */
  private readCursor(organizationId: string, cursor: string): string {
    const [payload, mac, extra] = cursor.split(".");
    if (!payload || !mac || extra !== undefined) throw new MachineRequestError("VALIDATION_FAILED");
    const expected = createHmac("sha256", this.cursorKey()).update(payload).digest();
    const given = Buffer.from(mac, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        o?: unknown;
        a?: unknown;
      };
      if (parsed.o !== organizationId || !isUuid(parsed.a)) throw new Error("cursor");
      return parsed.a;
    } catch {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
  }

  private async r08(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    for (const name of new Set(req.query.keys())) {
      if ((name !== "limit" && name !== "cursor") || req.query.getAll(name).length !== 1) {
        throw new MachineRequestError("VALIDATION_FAILED");
      }
    }
    const rawLimit = req.query.get("limit");
    if (rawLimit !== null && !/^\d{1,3}$/.test(rawLimit))
      throw new MachineRequestError("VALIDATION_FAILED");
    const limit = rawLimit === null ? R08_DEFAULT_LIMIT : Number(rawLimit);
    if (limit < 1 || limit > R08_MAX_LIMIT) throw new MachineRequestError("VALIDATION_FAILED");
    const rawCursor = req.query.get("cursor");
    const after = rawCursor === null ? null : this.readCursor(organizationId, rawCursor);

    const { rows, sessions } = await withTenant(
      this.db,
      { organizationId, actorService: "cmiam" },
      async (trx) => {
        let query = trx
          .selectFrom("users as u")
          .leftJoin("iam_account_link as l", (join) =>
            join
              .onRef("l.local_user_id", "=", "u.id")
              .onRef("l.organization_id", "=", "u.organization_id"),
          )
          .select([
            "u.id",
            "u.name",
            "u.email",
            "u.role",
            "u.status",
            "u.team_id",
            "u.permission_profile_id",
            "u.is_master_email",
            "l.account_link_id",
            "l.external_id",
            "l.status as link_status",
          ])
          .where("u.organization_id", "=", organizationId);
        if (after !== null) query = query.where("u.id", ">", after);
        const page = await query
          .orderBy("u.id")
          .limit(limit + 1)
          .execute();
        const ids = page.slice(0, limit).map((r) => r.id);
        // `user_sessions` não tem RLS (migration 0084): o recorte é a organização E os ids da página.
        const last =
          ids.length === 0
            ? []
            : await trx
                .selectFrom("user_sessions")
                .select(["user_id", sql<Date>`max(created_at)`.as("last_session_at")])
                .where("organization_id", "=", organizationId)
                .where("user_id", "in", ids)
                .groupBy("user_id")
                .execute();
        return { rows: page, sessions: new Map(last.map((s) => [s.user_id, s.last_session_at])) };
      },
    );

    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const status: Record<string, string> = {
      ativo: "active",
      "convite-pendente": "pending",
      inativo: "inactive",
      removido: "removed",
    };
    const users = pageRows.map((r) => {
      const removed = r.status === "removido";
      const last = sessions.get(r.id);
      return {
        local_user_id: r.id,
        // Conta removida volta com `external_id`, `name` e `email` nulos (doc 03 §8, R08).
        external_id: removed ? null : (r.external_id ?? null),
        account_link_id: r.account_link_id ?? null,
        link_state:
          r.link_status === "active" || r.link_status === "frozen" ? r.link_status : "none",
        name: removed ? null : r.name,
        email: removed ? null : r.email,
        status: status[r.status] ?? "inactive",
        is_admin: r.role === "org_admin",
        is_master_email: r.is_master_email,
        // O CMCRM não tem `last_login_at`: max(user_sessions.created_at) inclui renovações, mede última atividade.
        last_session_at: last ? new Date(last).toISOString() : null,
        assignment: { permission_profile_id: r.permission_profile_id, team_id: r.team_id },
        // Itens parados nascem do repasse de R06 (F4); até lá não existe fila de parados no CMCRM.
        parked_item_count: 0,
      };
    });
    const lastRow = pageRows[pageRows.length - 1];
    return {
      snapshot_at: new Date().toISOString(),
      next_cursor: hasMore && lastRow ? this.signCursor(organizationId, lastRow.id) : null,
      users,
    };
  }

  // -------------------------------------------------------------------------------------------
  // R14 — validação de vínculos em lote (sem gravar)
  // -------------------------------------------------------------------------------------------

  private async r14(
    req: AuthenticatedMachineRequest,
    bytes: Uint8Array,
  ): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    const items = requireBatch(parseJsonBody(bytes, ["items"])["items"]).map((raw) => {
      if (
        Object.keys(raw).some(
          (k) => k !== "item_ref" && k !== "external_id" && k !== "local_user_id",
        )
      ) {
        throw new MachineRequestError("VALIDATION_FAILED");
      }
      const externalId = raw["external_id"];
      if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");
      return {
        item_ref: str(raw["item_ref"]),
        external_id: externalId,
        local_user_id: str(raw["local_user_id"]),
      };
    });
    const localIds = [...new Set(items.map((i) => i.local_user_id).filter(isUuid))];
    const externalIds = [...new Set(items.map((i) => i.external_id))];

    const { users, byUser, byExternal } = await withTenant(
      this.db,
      { organizationId, actorService: "cmiam" },
      async (trx) => {
        const found =
          localIds.length === 0
            ? []
            : await trx
                .selectFrom("users")
                .select(["id", "status"])
                .where("id", "in", localIds)
                .execute();
        const links =
          localIds.length === 0
            ? []
            : await trx
                .selectFrom("iam_account_link")
                .select(["local_user_id", "external_id"])
                .where("local_user_id", "in", localIds)
                .execute();
        const linksByExternal = await trx
          .selectFrom("iam_account_link")
          .select(["local_user_id", "external_id"])
          .where("external_id", "in", externalIds)
          .execute();
        return {
          users: new Map(found.map((u) => [u.id, u.status])),
          byUser: new Map(links.map((l) => [l.local_user_id, l.external_id])),
          byExternal: new Set(linksByExternal.map((l) => l.external_id)),
        };
      },
    );

    const item_result = items.map((item) => {
      let code: ErrorCode | null = null;
      const status = users.get(item.local_user_id);
      if (status === undefined) code = "LOCAL_USER_NOT_FOUND";
      else if (status === "removido") code = "USER_TERMINAL";
      else if (byUser.has(item.local_user_id)) {
        // Mesmo par já ligado é idempotente (doc 03 §8); só outro external_id é recusado.
        if (byUser.get(item.local_user_id) !== item.external_id) code = "LOCAL_USER_ALREADY_LINKED";
      } else if (byExternal.has(item.external_id)) code = "EXTERNAL_ID_CONFLICT";
      if (code === null) return { item_ref: item.item_ref, outcome: "validated" };
      return {
        item_ref: item.item_ref,
        outcome: "failed",
        error: {
          code,
          message: ITEM_MESSAGES[code] ?? "Item recusado.",
          retryable: false,
          details: {},
        },
      };
    });
    const failed = item_result.filter((i) => i.outcome === "failed").length;
    return {
      summary: { total: items.length, succeeded: items.length - failed, failed },
      item_result,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Escrita: idempotência, fencing, auditoria
  // -------------------------------------------------------------------------------------------

  private async idempotent(
    req: AuthenticatedMachineRequest,
    body: Record<string, unknown>,
    execute: (ctx: {
      organizationId: string;
      key: string;
      fencingToken: string;
    }) => Promise<unknown>,
  ): Promise<MachineResponse> {
    if (!routeRequiresIdempotencyKey(req.route)) throw new Error(`${req.route} não escreve`);
    const organizationId = req.tenantId;
    const key = body["idempotency_key"];
    const out = await runIdempotent({
      store: new PgIdempotencyStore(this.db, organizationId),
      key,
      fingerprint: requestFingerprint({ htm: req.htm, htp: req.htp, bodySha256: req.bodySha256 }),
      requestJti: req.jti,
      execute: async ({ fencingToken }) => {
        try {
          return await execute({ organizationId, key: key as string, fencingToken });
        } catch (err) {
          if (err instanceof MachineRequestError && PROTECTION_REFUSALS.has(err.code)) {
            await this.auditRefusal(req, key as string, err.code);
          }
          throw err;
        }
      },
    });
    if (out.status === 200 && "result" in out) return this.ok(req, out.result, out.replay);
    const error = (out as { error: { error: { code: string } } }).error;
    if (error.error.code === "IDEMPOTENCY_KEY_REUSED") {
      await this.auditRefusal(req, typeof key === "string" ? key : null, "IDEMPOTENCY_KEY_REUSED");
    }
    const retryAfterSec = (out as { retryAfterSec?: number }).retryAfterSec;
    return {
      status: out.status,
      body: error,
      ...(retryAfterSec === undefined ? {} : { retryAfterSec }),
    };
  }

  /**
   * Fencing de verdade: dentro da transação do negócio, a linha de idempotência precisa continuar
   * com o MEU `fencing_token` e em andamento. Uma execução antiga que volta depois da retomada
   * encontra o token maior e não grava nada (`IDEMPOTENCY_IN_PROGRESS`).
   */
  private async assertFence(
    trx: Trx,
    organizationId: string,
    key: string,
    fencingToken: string,
  ): Promise<void> {
    const row = await trx
      .selectFrom("iam_applied_operation")
      .select("idempotency_key")
      .where("organization_id", "=", organizationId)
      .where("idempotency_key", "=", key)
      .where("fencing_token", "=", fencingToken)
      .where("status", "=", "in_progress")
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new MachineRequestError("IDEMPOTENCY_IN_PROGRESS", {}, false);
  }

  private auditChanges(
    req: AuthenticatedMachineRequest,
    key: string | null,
    extra: Record<string, unknown>,
  ): string {
    return JSON.stringify({
      actor_machine: {
        system: "cmiam",
        component: req.actorMachineComponent,
        trigger: req.trigger,
      },
      actor_human: req.actorHumanExternalId ? { external_id: req.actorHumanExternalId } : null,
      scope: req.scope,
      jti: req.jti,
      idempotency_key: key,
      route: req.route,
      ...extra,
    });
  }

  private async audit(
    trx: Trx,
    req: AuthenticatedMachineRequest,
    ctx: ActorContext,
    key: string | null,
    action: string,
    entityId: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: ctx.organizationId,
        actor_user_id: ctx.adminUserId,
        action,
        entity_table: "iam_account_link",
        entity_id: entityId,
        changes: this.auditChanges(req, key, extra),
        actor_service: "cmiam",
      })
      .execute();
  }

  /** Recusa de proteção e chave reutilizada: alerta auditado, em transação própria (best effort). */
  private async auditRefusal(
    req: AuthenticatedMachineRequest,
    key: string | null,
    code: ErrorCode,
  ): Promise<void> {
    try {
      await withTenant(this.db, { organizationId: req.tenantId, actorService: "cmiam" }, (trx) =>
        this.audit(
          trx,
          req,
          { organizationId: req.tenantId, adminUserId: null },
          key,
          `cmiam.refused.${code.toLowerCase()}`,
          req.tenantId,
          { result: "refused", error_code: code },
        ),
      );
    } catch {
      this.logger.error(`não consegui auditar a recusa ${code} (org ${req.tenantId})`);
    }
  }

  /**
   * Alerta local aos administradores (doc 03 §6): uma linha em `notifications` (o sino da
   * interface, mesmo canal de `NotificationsService.createForOrgAdmins`) para cada administrador
   * ATIVO da organização, na transação do negócio: sem a mudança não há alerta, e a mudança não
   * fica sem alerta. Texto e `source_id` só trazem identificadores, nunca nome nem e-mail.
   */
  private async alertOrgAdmins(
    trx: Trx,
    organizationId: string,
    alert: { title: string; body: string; accountLinkId: string },
  ): Promise<void> {
    await alertarAdministradores(trx, organizationId, {
      title: alert.title,
      body: alert.body,
      sourceTable: "iam_account_link",
      sourceId: alert.accountLinkId,
    });
  }

  /** `actor_human` precisa ser, hoje, um administrador ativo do produto com vínculo ativo (doc 03 §6). */
  private async requireProductAdmin(trx: Trx, req: AuthenticatedMachineRequest): Promise<string> {
    const external = req.actorHumanExternalId;
    const admin = external
      ? await trx
          .selectFrom("iam_account_link as l")
          .innerJoin("users as u", (join) =>
            join
              .onRef("u.id", "=", "l.local_user_id")
              .onRef("u.organization_id", "=", "l.organization_id"),
          )
          .select("u.id")
          .where("l.organization_id", "=", req.tenantId)
          .where("l.external_id", "=", external)
          .where("l.status", "=", "active")
          .where("u.role", "=", "org_admin")
          .where("u.status", "=", "ativo")
          .executeTakeFirst()
      : undefined;
    if (!admin) throw new MachineRequestError("ACTOR_NOT_PRODUCT_ADMIN", {}, false);
    return admin.id;
  }

  // -------------------------------------------------------------------------------------------
  // R15 — criação de vínculo confirmado
  // -------------------------------------------------------------------------------------------

  private async r15(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, [
      "idempotency_key",
      "account_link_id",
      "external_id",
      "local_user_id",
    ]);
    const accountLinkId = body["account_link_id"];
    const externalId = body["external_id"];
    const localUserId = str(body["local_user_id"]);
    if (!isUuid(accountLinkId) || !isUuid(externalId))
      throw new MachineRequestError("VALIDATION_FAILED");

    // Sessões locais revogadas na transação: o cache do guard só é marcado DEPOIS do commit.
    const revogadas: string[] = [];
    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(
        this.db,
        {
          organizationId,
          actorService: "cmiam",
          actorContext: {
            actor_machine: {
              system: "cmiam",
              component: req.actorMachineComponent,
              trigger: req.trigger,
            },
            actor_human: { external_id: req.actorHumanExternalId },
          },
        },
        async (trx) => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          const adminUserId = await this.requireProductAdmin(trx, req);

          const user = isUuid(localUserId)
            ? await trx
                .selectFrom("users")
                .select(["id", "status", "role"])
                .where("id", "=", localUserId)
                .executeTakeFirst()
            : undefined;
          if (!user) throw new MachineRequestError("LOCAL_USER_NOT_FOUND");
          if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");

          const existing = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id", "external_id", "linked_at"])
            .where((eb) =>
              eb.or([
                eb("account_link_id", "=", accountLinkId),
                eb("local_user_id", "=", user.id),
                eb("external_id", "=", externalId),
              ]),
            )
            .execute();
          const same = existing.find(
            (l) =>
              l.account_link_id === accountLinkId &&
              l.local_user_id === user.id &&
              l.external_id === externalId,
          );
          if (same) {
            return {
              outcome: "unchanged",
              account_link_id: accountLinkId,
              link_state: "active",
              external_id: externalId,
              local_user_id: user.id,
              linked_at: new Date(same.linked_at).toISOString(),
            };
          }
          // Ordem do doc 03 §8 (R15): a conta, depois o `external_id`, depois o id do vínculo.
          if (existing.some((l) => l.local_user_id === user.id))
            throw new MachineRequestError("LOCAL_USER_ALREADY_LINKED");
          if (existing.some((l) => l.external_id === externalId))
            throw new MachineRequestError("EXTERNAL_ID_CONFLICT");
          if (existing.some((l) => l.account_link_id === accountLinkId))
            throw new MachineRequestError("ACCOUNT_LINK_CONFLICT");

          let linkedAt: Date;
          try {
            const created = await trx
              .insertInto("iam_account_link")
              .values({
                organization_id: organizationId,
                account_link_id: accountLinkId,
                local_user_id: user.id,
                external_id: externalId,
                status: "active",
              })
              .returning("linked_at")
              .executeTakeFirstOrThrow();
            linkedAt = new Date(created.linked_at);
          } catch (err) {
            // Corrida entre dois pedidos: o banco é a última palavra (constraints da migration 0123).
            const constraint = (err as { constraint?: string }).constraint;
            if (constraint === "iam_account_link_user_uq")
              throw new MachineRequestError("LOCAL_USER_ALREADY_LINKED");
            if (constraint === "iam_account_link_external_uq")
              throw new MachineRequestError("EXTERNAL_ID_CONFLICT");
            if (constraint === "iam_account_link_pkey")
              throw new MachineRequestError("ACCOUNT_LINK_CONFLICT");
            throw err;
          }
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.link.create",
            accountLinkId,
            {
              result: "created",
              account_link_id: accountLinkId,
              external_id: externalId,
              local_user_id: user.id,
            },
          );
          // A conta passa a ser gerida: a sessão local que ela já tinha (refresh de 30 dias) cai.
          revogadas.push(
            ...(await revogarSessoesLocaisDeContasGeridas(trx, organizationId, user.id)),
          );
          if (user.role === "org_admin") {
            await this.alertOrgAdmins(trx, organizationId, {
              title: "Conta administradora vinculada ao login único",
              body: `O CMIaM vinculou uma conta administradora (usuário ${user.id}) ao login único.`,
              accountLinkId,
            });
          }
          return {
            outcome: "created",
            account_link_id: accountLinkId,
            link_state: "active",
            external_id: externalId,
            local_user_id: user.id,
            linked_at: linkedAt.toISOString(),
          };
        },
      ).then((resultado) => {
        this.auth.marcarRevogadas(revogadas);
        return resultado;
      }),
    );
  }

  // -------------------------------------------------------------------------------------------
  // R16 — revogação de vínculo
  // -------------------------------------------------------------------------------------------

  private async r16(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "reason_code"]);
    const reason = body["reason_code"];
    if (reason !== "admin" && reason !== "product_removed")
      throw new MachineRequestError("VALIDATION_FAILED");
    const accountLinkId = req.pathParams["account_link_id"];
    if (!isUuid(accountLinkId)) throw new MachineRequestError("VALIDATION_FAILED");

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(
        this.db,
        {
          organizationId,
          actorService: "cmiam",
          actorContext: {
            actor_machine: {
              system: "cmiam",
              component: req.actorMachineComponent,
              trigger: req.trigger,
            },
            actor_human: { external_id: req.actorHumanExternalId },
          },
        },
        async (trx) => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          // A mesma trava por tenant da proteção do último administrador (`users-teams.service`).
          await sql`select pg_advisory_xact_lock(hashtext(${organizationId}))`.execute(trx);
          const adminUserId = await this.requireProductAdmin(trx, req);

          const link = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id", "external_id"])
            .where("account_link_id", "=", accountLinkId)
            .executeTakeFirst();
          if (!link) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");

          const target = await trx
            .selectFrom("users")
            .select(["id", "role", "status", "password_hash"])
            .where("id", "=", link.local_user_id)
            .executeTakeFirst();
          // Administrador ativo que só entra por este vínculo (sem senha local): se for o último, recusa.
          if (
            target &&
            target.role === "org_admin" &&
            target.status === "ativo" &&
            !target.password_hash
          ) {
            const others = await trx
              .selectFrom("users as u")
              .select("u.id")
              .where("u.organization_id", "=", organizationId)
              .where("u.role", "=", "org_admin")
              .where("u.status", "=", "ativo")
              .where("u.id", "!=", target.id)
              .where((eb) =>
                eb.or([
                  eb("u.password_hash", "is not", null),
                  eb.exists(
                    eb
                      .selectFrom("iam_account_link as l2")
                      .select("l2.account_link_id")
                      .whereRef("l2.local_user_id", "=", "u.id")
                      .where("l2.status", "=", "active"),
                  ),
                ]),
              )
              .limit(1)
              .executeTakeFirst();
            if (!others) throw new MachineRequestError("LAST_ADMIN_PROTECTED");
          }

          // Só a chamada: cortar o acesso é do `AuthService`. Antes de apagar o vínculo, para que uma
          // falha deixe o vínculo no lugar e a repetição (nova lease) conclua.
          await this.auth.revogarSessoesDoUsuario(link.local_user_id, MOTIVO_VINCULO_REVOGADO);
          await trx
            .deleteFrom("iam_account_link")
            .where("organization_id", "=", organizationId)
            .where("account_link_id", "=", accountLinkId)
            .execute();
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.link.revoke",
            accountLinkId,
            {
              result: "updated",
              account_link_id: accountLinkId,
              external_id: link.external_id,
              local_user_id: link.local_user_id,
              reason_code: reason,
            },
          );
          await this.alertOrgAdmins(trx, organizationId, {
            title: "Vínculo de conta com o login único revogado",
            body: `O CMIaM revogou o vínculo da conta ${link.local_user_id} (motivo: ${reason}); as sessões dela foram encerradas.`,
            accountLinkId,
          });
          return { outcome: "updated", account_link_id: accountLinkId };
        },
      ),
    );
  }

  // -------------------------------------------------------------------------------------------
  // R17 — material de contingência (verificador)
  // -------------------------------------------------------------------------------------------

  /**
   * Lote de 1 a 200 itens `{item_ref, external_id, local_user_id, identity_epoch, mfa_required,
   * verifier, contingency_codes}` (doc 02 §7). Cada item tem transação própria: a falha de um não
   * desfaz os demais. SÓ chave da classe `contingency` chega aqui (o SDK recusa as outras).
   *
   * O produto grava `HMAC-SHA-256(pepper, h)` (`storedVerifierValue` do SDK) e DESCARTA o `h`: ele
   * nunca é guardado, devolvido, auditado nem registrado, e o `item_result` não o repete. O corpo
   * desta rota não entra em log (o controller não registra corpo; os serializers do `pino` são lista
   * de permissão). O pepper é lido ANTES da idempotência: pepper ausente é 500 retentável, sem
   * deixar uma operação presa em andamento.
   *
   * Regras do doc 03 §8 (R17): `identity_epoch` MENOR que o guardado responde `unchanged`; conta
   * sem vínculo ativo, `ACCOUNT_LINK_NOT_FOUND`; conta removida, `USER_TERMINAL`; conta
   * ADMINISTRADORA exige `trigger=admin_action` e `actor_human` administrador do produto, senão
   * `ACTOR_NOT_PRODUCT_ADMIN` (nada gravado, recusa auditada e alerta aos administradores); material
   * aceito para administrador também gera alerta local. Os códigos de contingência (F4) não são
   * gravados. Avanço do epoch SEM verificador novo apaga o antigo (a senha mudou: o verificador
   * velho não vale mais).
   */
  private async r17(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "items"]);
    const items = requireBatch(body["items"]).map(parseR17Item);
    const pepper = this.peppers.current();

    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const item_result: Array<Record<string, unknown>> = [];
      for (const item of items) {
        item_result.push(
          await this.r17Item(req, { organizationId, key, fencingToken }, item, pepper),
        );
      }
      const failed = item_result.filter((i) => i["outcome"] === "failed").length;
      return {
        summary: { total: items.length, succeeded: items.length - failed, failed },
        item_result,
      };
    });
  }

  private async r17Item(
    req: AuthenticatedMachineRequest,
    ctx: { organizationId: string; key: string; fencingToken: string },
    item: R17Item,
    pepper: { id: string; bytes: Uint8Array },
  ): Promise<Record<string, unknown>> {
    const { organizationId, key, fencingToken } = ctx;
    let linkIdForAlert: string | null = null;
    try {
      const outcome = await withTenant(
        this.db,
        {
          organizationId,
          actorService: "cmiam",
          actorContext: {
            actor_machine: {
              system: "cmiam",
              component: req.actorMachineComponent,
              trigger: req.trigger,
            },
            actor_human: { external_id: req.actorHumanExternalId },
          },
        },
        async (trx): Promise<R17Outcome> => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          const link = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "external_id"])
            .where("local_user_id", "=", item.localUserId)
            .where("status", "=", "active")
            .executeTakeFirst();
          if (!link || link.external_id !== item.externalId) {
            throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          }
          linkIdForAlert = link.account_link_id;
          const user = await trx
            .selectFrom("users")
            .select(["id", "role", "status"])
            .where("id", "=", item.localUserId)
            .executeTakeFirst();
          if (!user) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");

          const isAdminTarget = user.role === "org_admin";
          let adminUserId: string | null = null;
          if (isAdminTarget) {
            if (req.trigger !== "admin_action") {
              throw new MachineRequestError("ACTOR_NOT_PRODUCT_ADMIN", {}, false);
            }
            adminUserId = await this.requireProductAdmin(trx, req);
          }

          const result = await this.gravarMaterial(trx, organizationId, item, pepper);
          if (result !== "unchanged") {
            await trx
              .insertInto("audit_log")
              .values({
                organization_id: organizationId,
                actor_user_id: adminUserId,
                action: "cmiam.contingency.material",
                entity_table: "iam_contingency_credential",
                entity_id: item.localUserId,
                // Só identificadores e metadados: nunca `h`, salt, MAC nem o pepper (só o id dele).
                changes: this.auditChanges(req, key, {
                  result,
                  local_user_id: item.localUserId,
                  identity_epoch: item.identityEpoch,
                  pepper_id: pepper.id,
                  verifier_delivered: item.verifier !== null,
                }),
                actor_service: "cmiam",
              })
              .execute();
            if (isAdminTarget) {
              await this.alertOrgAdmins(trx, organizationId, {
                title: "Verificador de contingência de administrador gravado",
                body: `O CMIaM gravou o verificador de contingência da conta administradora ${item.localUserId}.`,
                accountLinkId: link.account_link_id,
              });
            }
          }
          return result;
        },
      );
      return { item_ref: item.itemRef, outcome };
    } catch (err) {
      if (!(err instanceof MachineRequestError)) throw err;
      // Perder o lease/fencing aborta o pedido inteiro, não só este item.
      if (err.code === "IDEMPOTENCY_IN_PROGRESS") throw err;
      if (err.code === "ACTOR_NOT_PRODUCT_ADMIN") {
        await this.refuseAdminMaterial(req, key, item.localUserId, linkIdForAlert);
      }
      return {
        item_ref: item.itemRef,
        outcome: "failed",
        error: {
          code: err.code,
          message: ITEM_MESSAGES[err.code] ?? "Item recusado.",
          retryable: false,
          details: {},
        },
      };
    }
  }

  /** Grava (ou não) o material do item; devolve o que aconteceu. Roda dentro da transação do item. */
  private async gravarMaterial(
    trx: Trx,
    organizationId: string,
    item: R17Item,
    pepper: { id: string; bytes: Uint8Array },
  ): Promise<R17Outcome> {
    const existing = await trx
      .selectFrom("iam_contingency_credential")
      .select(["identity_epoch", "mfa_required", "salt", "verifier_mac", "pepper_id"])
      .where("local_user_id", "=", item.localUserId)
      .forUpdate()
      .executeTakeFirst();
    const epoch = BigInt(item.identityEpoch);
    const existingEpoch = existing ? BigInt(existing.identity_epoch) : null;
    // Epoch MENOR que o guardado: chegou atrasado, nada muda (doc 03, R17).
    if (existingEpoch !== null && existingEpoch > epoch) return "unchanged";

    if (item.verifier === null) {
      if (!existing || existingEpoch === null) return "unchanged";
      if (epoch > existingEpoch) {
        // A senha mudou e o CMIaM não mandou o verificador novo: o antigo não vale mais.
        await trx
          .deleteFrom("iam_contingency_credential")
          .where("local_user_id", "=", item.localUserId)
          .execute();
        return "updated";
      }
      if (item.mfaRequired === undefined || item.mfaRequired === existing.mfa_required) {
        return "unchanged";
      }
      await trx
        .updateTable("iam_contingency_credential")
        .set({ mfa_required: item.mfaRequired, updated_at: new Date().toISOString() })
        .where("local_user_id", "=", item.localUserId)
        .execute();
      return "updated";
    }

    const material = item.verifier;
    const mac = Buffer.from(storedVerifierValue(pepper.bytes, material.h));
    material.h.fill(0);
    const salt = Buffer.from(material.salt);
    const mfaRequired = item.mfaRequired ?? existing?.mfa_required ?? false;
    if (
      existing &&
      existingEpoch === epoch &&
      existing.pepper_id === pepper.id &&
      existing.mfa_required === mfaRequired &&
      Buffer.compare(Buffer.from(existing.salt), salt) === 0 &&
      Buffer.compare(Buffer.from(existing.verifier_mac), mac) === 0
    ) {
      return "unchanged";
    }
    // Vale o MENOR entre `expires_at` e `issued_at + verifier_ttl_days` (doc 02 §7): finito sempre.
    const ttlMs = this.contingencyOptions.verifierTtlDays * 86_400_000;
    const expiresAt = new Date(
      Math.min(Date.parse(material.expiresAt), Date.parse(material.issuedAt) + ttlMs),
    ).toISOString();
    const values = {
      alg: material.alg,
      salt,
      verifier_mac: mac,
      pepper_id: pepper.id,
      identity_epoch: epoch.toString(),
      mfa_required: mfaRequired,
      issued_at: new Date(material.issuedAt).toISOString(),
      expires_at: expiresAt,
      last_used_at: null,
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await trx
        .updateTable("iam_contingency_credential")
        .set(values)
        .where("local_user_id", "=", item.localUserId)
        .execute();
      return "updated";
    }
    await trx
      .insertInto("iam_contingency_credential")
      .values({ organization_id: organizationId, local_user_id: item.localUserId, ...values })
      .execute();
    return "created";
  }

  /** Material de administrador sem autor administrador: recusa auditada e alerta, em transação própria. */
  private async refuseAdminMaterial(
    req: AuthenticatedMachineRequest,
    key: string,
    localUserId: string,
    accountLinkId: string | null,
  ): Promise<void> {
    await this.auditRefusal(req, key, "ACTOR_NOT_PRODUCT_ADMIN");
    if (!accountLinkId) return;
    try {
      await withTenant(this.db, { organizationId: req.tenantId, actorService: "cmiam" }, (trx) =>
        this.alertOrgAdmins(trx, req.tenantId, {
          title: "Verificador de contingência de administrador recusado",
          body: `O CMIaM tentou gravar o verificador de contingência da conta administradora ${localUserId} sem um administrador do produto como autor; nada foi gravado.`,
          accountLinkId,
        }),
      );
    } catch {
      this.logger.error(`não consegui gravar o alerta de R17 recusada (org ${req.tenantId})`);
    }
  }

  // -------------------------------------------------------------------------------------------
  // R18 — aviso sem dados
  // -------------------------------------------------------------------------------------------

  /**
   * `{type}` → `{outcome:"accepted"}`. No máximo um aviso de cada tipo por 10 s (SDK, `NoticeHandler`,
   * um por organização: o aviso de uma não consome a janela da outra). A chave
   * `jwks-changed:<fingerprint>:cmcrm` é da fila do CMIaM e NÃO viaja no pedido (SDK, `NoticeHandler`);
   * a repetição do mesmo aviso é absorvida pela janela e não chama o gancho de novo.
   */
  private r18(req: AuthenticatedMachineRequest, bytes: Uint8Array): { outcome: "accepted" } {
    const organizationId = req.tenantId;
    let handler = this.notices.get(organizationId);
    if (!handler) {
      handler = new NoticeHandler(
        {
          onJwksChanged: () => this.jwks.invalidate(organizationId),
          onSecurityEventsAvailable: () => {
            this.logger.log(`security_events_available aceito (org ${organizationId})`);
            // O aviso não carrega dado: só antecipa a consulta de P05, que roda em segundo plano.
            this.feed?.disparar(organizationId);
          },
        },
        () => Date.now(),
      );
      this.notices.set(organizationId, handler);
    }
    handler.handle(bytes);
    return { outcome: "accepted" };
  }
}
