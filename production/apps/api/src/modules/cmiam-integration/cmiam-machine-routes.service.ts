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
  CONTINGENCY_PREPARING_FEATURE,
  OFFBOARD_PREPARING_FEATURE,
  IDENTITY_FEATURE,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { lockEmail } from "./email-lock.js";
import { sql, type Kysely, type Transaction } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import {
  CMIAM_SECURITY_EVENTS_NOTICE,
  type SecurityEventsNotice,
} from "../cmiam-contingency/cmiam-security-feed.service.js";
import {
  lerCodigosDeR17,
  substituirCodigosDaConta,
  type CodigoDeR17,
} from "../cmiam-contingency/contingency-codes.js";
import { invalidarAcessoDeContingencia } from "../cmiam-contingency/contingency-access.js";
import {
  CMIAM_CONTINGENCY_OPTIONS,
  type ContingencyOptions,
} from "../cmiam-contingency/contingency-options.js";
import { ContingencyPeppers } from "../cmiam-contingency/contingency-peppers.js";
import { alertarAdministradores } from "../cmiam-login/cmiam-auditoria.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";
import { CMIAM_JWKS_INVALIDATION, type CmiamJwksInvalidation } from "./cmiam-jwks-invalidation.js";
import { PgIdempotencyStore } from "./cmiam-machine-store.js";
import {
  checkHandoverDestination,
  countHandoverItemsByTypeForUsers,
  countHandoverItemsForUsers,
  HANDOVER_ITEM_TYPES,
  listHandoverItems,
  moveHandoverItems,
  parkedReasons,
  type HandoverItemType,
} from "../users-teams/handover-items.js";
import { existsOtherActiveAdmin, lockOrganizationAdmins } from "../users-teams/last-admin.js";
import {
  FIRST_ADMIN_FEATURE,
  FIRST_ADMIN_OPEN_FEATURE,
  lerPorta,
  reservar,
} from "./first-admin.js";
import {
  clearLocalDeactivation,
  eraseUserAccount,
  wasLocallyDeactivated,
} from "../users-teams/erase-user.js";
import { USER_AUDIT_PURGER, type UserAuditPurger } from "../users-teams/user-audit-purger.js";
import {
  permissionProfileEntryVersion,
  teamEntryVersion,
  type ProfileEntryRow,
  type TeamEntryRow,
} from "./cmiam-catalog-entry.js";
import {
  SENSITIVE_CAPABILITIES,
  addedAdministrative,
  isAdministrative,
  readCatalog,
  readProfile,
  readTeam,
} from "./cmiam-catalog-store.js";
import { isCapabilityKey } from "../permissions/capability.js";
import { insertCustomProfile } from "../permissions/permission-profiles.service.js";
import {
  countTeamMembers,
  countTeamSalesTargets,
  isValidTeamManager,
} from "../users-teams/team-rules.js";
import { emPreparacao, readIntegrationMode } from "./integration-mode.js";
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
  "R02",
  "R03",
  "R04",
  "R05",
  "R06",
  "R07",
  "R08",
  "R09",
  "R10",
  "R11",
  "R12",
  "R13",
  "R14",
  "R15",
  "R16",
  "R17",
  "R18",
  "R19",
  "R20",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Motivo gravado em `user_sessions.revoked_reason` quando R16 derruba as sessões da conta. */
const MOTIVO_VINCULO_REVOGADO = "vinculo-revogado";
const R08_DEFAULT_LIMIT = 200;
const R08_MAX_LIMIT = 500;
const R20_CURSOR_LABEL = "cmiam-r20-cursor-v1";
const PROTECTION_REFUSALS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "ACTOR_NOT_PRODUCT_ADMIN",
  "LAST_ADMIN_PROTECTED",
  "SELF_ACTION_FORBIDDEN",
  "RATE_LIMITED",
]);

const ITEM_MESSAGES: Partial<Record<ErrorCode, string>> = {
  LOCAL_USER_NOT_FOUND: "Conta local inexistente.",
  LOCAL_USER_ALREADY_LINKED: "A conta local já tem vínculo.",
  EXTERNAL_ID_CONFLICT: "O identificador externo já está vinculado a outra conta.",
  USER_TERMINAL: "A conta local está em estado terminal.",
  ACCOUNT_LINK_NOT_FOUND: "A conta não tem vínculo ativo com esta identidade.",
  ACTOR_NOT_PRODUCT_ADMIN: "O autor da ação não é administrador do produto.",
  ACCOUNT_LINK_CONFLICT: "O identificador do vínculo já existe.",
  // A MESMA frase para e-mail de outra conta deste tenant, de outro tenant ou de operador (doc 03, R02).
  EMAIL_CONFLICT: "E-mail já usado por outra conta.",
  ASSIGNMENT_INVALID: "Perfil ou equipe inexistente, inativo ou de outra organização.",
  ADMIN_SCOPE_REQUIRED: "O perfil tem capacidade administrativa; o caminho é R05.",
};

const R07_REASONS: ReadonlySet<string> = new Set(["security", "central_logout", "admin_request"]);
const R06_REASONS: ReadonlySet<string> = new Set([
  "termination",
  "directory_absent",
  "admin_request",
]);
/** R06: teto de desligamentos por organização na última hora (doc 03 §6); `CMIAM_R06_MAX_PER_HOUR` ajusta. */
const R06_DEFAULT_MAX_PER_HOUR = 30;
const R06_ACTION = "cmiam.user.offboard";
const R19_ACTION = "cmiam.user.erase";
/** `user_sessions.revoked_reason` de R06. */
const MOTIVO_DESLIGAMENTO = "cmiam-offboard";
const MOTIVO_ELIMINACAO = "cmiam-erase";
const R09_DEFAULT_LIMIT = 200;
const R09_MAX_LIMIT = 500;

function r06MaxPerHour(): number {
  const configured = Number(process.env["CMIAM_R06_MAX_PER_HOUR"]);
  return Number.isInteger(configured) && configured > 0 ? configured : R06_DEFAULT_MAX_PER_HOUR;
}
/** `user_sessions.revoked_reason` de R07 e da troca de e-mail por R03. */
const MOTIVO_TROCA_DE_EMAIL = "cmiam-troca-de-email";
/** Valor único aceito em `reactivation_origin` do R03 (CMIaM `docs/03-api-de-maquina.md`, R03). */
const REACTIVATION_ORIGIN_INSTALLATION_ADMIN = "installation_admin";

type R02Outcome = "created" | "unchanged";

/** `identity` de R02/R03 (ESPEC-F1 (d)): o que o CMIaM sabe da pessoa e o produto só mostra. */
interface Identidade {
  identity_status: string;
  identity_mfa_enrolled: boolean;
  identity_origin: string | null;
}

const IDENTITY_STATUS: ReadonlySet<unknown> = new Set([
  "invited",
  "active",
  "suspended",
  "disabled",
]);
const IDENTITY_ORIGIN: ReadonlySet<unknown> = new Set([
  "invite",
  "directory",
  "product_import",
  "temporary_password",
]);

/** Ausente é `undefined` (o gravado fica). Presente e fora do formato recusa o pedido inteiro. */
function parseIdentity(value: unknown): Identidade | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const { status, mfa_enrolled, never_signed_in_origin, ...resto } = value as Record<
    string,
    unknown
  >;
  const origin = never_signed_in_origin ?? null;
  if (
    Object.keys(resto).length > 0 ||
    !IDENTITY_STATUS.has(status) ||
    typeof mfa_enrolled !== "boolean" ||
    // A origem só existe para quem nunca entrou.
    (origin !== null && (status !== "invited" || !IDENTITY_ORIGIN.has(origin)))
  ) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return {
    identity_status: status as string,
    identity_mfa_enrolled: mfa_enrolled,
    identity_origin: origin as string | null,
  };
}

/** `users.status` do CMCRM como o contrato fala (mesma tabela de R08). */
const R03_STATUS: Record<string, string> = {
  ativo: "active",
  "convite-pendente": "pending",
  inativo: "inactive",
  removido: "removed",
};

interface R02Item {
  itemRef: string;
  externalId: string;
  accountLinkId: string;
  name: string;
  /** Sempre minúsculo: o login procura por `lower(email)` exato (`candidatosPorEmail`). */
  email: string;
  permissionProfileId: string | null;
  teamId: string | null;
  identity: Identidade | undefined;
}

/** Forma mínima: uma só `@`, algo antes, domínio com ponto no meio, sem espaço (a entrega é do CMIaM). */
function emailShapeOk(email: string): boolean {
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@") || /\s/.test(email)) return false;
  const dot = email.lastIndexOf(".");
  return dot > at + 1 && dot < email.length - 1;
}

function parseEmail(value: unknown): string {
  const email = str(value, 254).trim().toLowerCase();
  if (!emailShapeOk(email)) throw new MachineRequestError("VALIDATION_FAILED");
  return email;
}

function parseName(value: unknown): string {
  const name = str(value, 200).trim();
  if (name === "") throw new MachineRequestError("VALIDATION_FAILED");
  return name;
}

/** `expected_entry_version`: ausente é `undefined`; presente precisa ser `sha256:` + 64 hex minúsculos. */
function parseExpectedEntryVersion(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^sha256:[0-9a-f]{64}$/.test(value)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return value;
}

interface FirstAdmin {
  replaces: string | null;
}

/** `first_admin` de R02/R05 (contrato 2B §3): só em ação de administrador, com autor humano. */
function parseFirstAdmin(req: AuthenticatedMachineRequest, raw: unknown): FirstAdmin | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const { replaces, ...resto } = raw as Record<string, unknown>;
  if (Object.keys(resto).length > 0 || (replaces !== null && !isUuid(replaces))) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  if (req.trigger !== "admin_action") throw new MachineRequestError("TRIGGER_NOT_ALLOWED");
  if (!req.actorHumanExternalId) throw new MachineRequestError("VALIDATION_FAILED");
  return { replaces };
}

/** Item de R02. Erro de esquema recusa o LOTE inteiro, antes de qualquer efeito. */
function parseR02Item(raw: Record<string, unknown>): R02Item {
  const allowed = [
    "item_ref",
    "external_id",
    "account_link_id",
    "name",
    "email",
    "assignment",
    "identity",
  ];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const externalId = raw["external_id"];
  const accountLinkId = raw["account_link_id"];
  if (!isUuid(externalId) || !isUuid(accountLinkId)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const assignment = raw["assignment"];
  if (
    typeof assignment !== "object" ||
    assignment === null ||
    Array.isArray(assignment) ||
    Object.keys(assignment).some((k) => k !== "permission_profile_id" && k !== "team_id")
  ) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const a = assignment as Record<string, unknown>;
  const nullableId = (v: unknown): string | null => {
    if (v === null) return null;
    return str(v);
  };
  if (!("permission_profile_id" in a) || !("team_id" in a)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return {
    itemRef: str(raw["item_ref"]),
    externalId,
    accountLinkId,
    name: parseName(raw["name"]),
    email: parseEmail(raw["email"]),
    permissionProfileId: nullableId(a["permission_profile_id"]),
    teamId: nullableId(a["team_id"]),
    identity: parseIdentity(raw["identity"]),
  };
}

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
  /** `null` = o item não traz `contingency_codes` (não muda os códigos gravados); lista = substitui todos. */
  codigos: CodigoDeR17[] | null;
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
  // `contingency_codes`: `[{code_id, h}]` (doc 02 §7). Esquema inválido recusa o LOTE inteiro.
  const codigos = codes === undefined || codes === null ? null : lerCodigosDeR17(codes);
  if (codes !== undefined && codes !== null && codigos === null) {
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
    codigos,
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

/** `kind` do caminho de R11 a R13: o CMCRM tem `permission_profile` e `team` (o `role` é do CMPCP). */
function catalogKind(req: AuthenticatedMachineRequest): "permission_profile" | "team" {
  const kind = req.pathParams["kind"];
  if (kind !== "permission_profile" && kind !== "team") {
    throw new MachineRequestError("CATALOG_KIND_NOT_SUPPORTED");
  }
  return kind;
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return value as Record<string, unknown>;
}

function optionalText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return value.trim() === "" ? null : value;
}

function profileName(value: unknown): string {
  const name = str(value, 60).trim();
  if (name.length < 2) throw new MachineRequestError("VALIDATION_FAILED");
  return name;
}

/** Lista de capacidades sem repetição e só com as do catálogo (`CAPABILITY_UNKNOWN` para as outras). */
function profileCapabilities(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    !value.every((c) => typeof c === "string") ||
    new Set(value).size !== value.length
  ) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  if (!value.every((c: string) => isCapabilityKey(c))) {
    throw new MachineRequestError("CAPABILITY_UNKNOWN");
  }
  return value as string[];
}

function onlyKeys(entry: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(entry).some((k) => !allowed.includes(k))) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
}

interface ProfileCreate {
  name: string;
  jobTitle: string | null;
  capabilities: string[];
}
interface TeamCreate {
  name: string;
  description: string | null;
  managerUserId: string | null;
}

/** `entry` de R11 para perfil. `data_scope` é declarado só para ser recusado; `slug` e `is_system` não existem. */
function parseProfileCreate(entry: Record<string, unknown>): ProfileCreate {
  onlyKeys(entry, ["name", "job_title", "capabilities", "data_scope"]);
  if (!("name" in entry) || !("capabilities" in entry)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const parsed = {
    name: profileName(entry["name"]),
    jobTitle: optionalText(entry["job_title"], 60),
    capabilities: profileCapabilities(entry["capabilities"]),
  };
  if ("data_scope" in entry) throw new MachineRequestError("DATA_SCOPE_NOT_ALLOWED");
  return parsed;
}

function parseTeamCreate(entry: Record<string, unknown>): TeamCreate {
  onlyKeys(entry, ["name", "description", "manager_local_user_id"]);
  const manager = entry["manager_local_user_id"];
  if (manager !== undefined && manager !== null && !isUuid(manager)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return {
    name: parseName(entry["name"]),
    description: optionalText(entry["description"], 1000),
    managerUserId: typeof manager === "string" ? manager : null,
  };
}

/** `changes` de R12 para perfil: `slug`, `data_scope` e `job_title` são reconhecidos para serem recusados como protegidos. */
function parseProfileChanges(changes: Record<string, unknown>): {
  name?: string;
  capabilities?: string[];
  protectedKeys: string[];
} {
  onlyKeys(changes, ["name", "capabilities", "slug", "data_scope", "job_title"]);
  if (Object.keys(changes).length === 0) throw new MachineRequestError("VALIDATION_FAILED");
  const protectedKeys = ["slug", "data_scope", "job_title"].filter((k) => k in changes);
  return {
    protectedKeys,
    ...("name" in changes ? { name: profileName(changes["name"]) } : {}),
    ...("capabilities" in changes
      ? { capabilities: profileCapabilities(changes["capabilities"]) }
      : {}),
  };
}

function parseTeamChanges(changes: Record<string, unknown>): {
  name?: string;
  description?: string | null;
  managerUserId?: string | null;
  isActive?: boolean;
} {
  onlyKeys(changes, ["name", "description", "manager_local_user_id", "is_active"]);
  if (Object.keys(changes).length === 0) throw new MachineRequestError("VALIDATION_FAILED");
  const manager = changes["manager_local_user_id"];
  if (manager !== undefined && manager !== null && !isUuid(manager)) {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  const active = changes["is_active"];
  if (active !== undefined && typeof active !== "boolean") {
    throw new MachineRequestError("VALIDATION_FAILED");
  }
  return {
    ...("name" in changes ? { name: parseName(changes["name"]) } : {}),
    ...("description" in changes
      ? { description: optionalText(changes["description"], 1000) }
      : {}),
    ...("manager_local_user_id" in changes
      ? { managerUserId: typeof manager === "string" ? manager : null }
      : {}),
    ...(typeof active === "boolean" ? { isActive: active } : {}),
  };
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
    private readonly auth: Pick<
      AuthService,
      "revogarSessoesDoUsuario" | "marcarRevogadas" | "emailEmUsoNaInstalacao"
    >,
    @Inject(CMIAM_JWKS_INVALIDATION) private readonly jwks: CmiamJwksInvalidation,
    @Inject(ContingencyPeppers) private readonly peppers: ContingencyPeppers,
    @Inject(CMIAM_CONTINGENCY_OPTIONS) private readonly contingencyOptions: ContingencyOptions,
    /** R19: a trilha de `users` do titular eliminado sai pela role `cmcrm_retention` do worker. */
    @Inject(USER_AUDIT_PURGER) private readonly auditPurger: UserAuditPurger,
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
        case "R02":
          return await this.r02(req, body);
        case "R03":
          return await this.r03(req, body);
        case "R04":
          return await this.r04(req, body);
        case "R05":
          return await this.r05(req, body);
        case "R06":
          return await this.r06(req, body);
        case "R07":
          return await this.r07(req, body);
        case "R08":
          return this.ok(req, await this.r08(req));
        case "R09":
          return this.ok(req, await this.r09(req));
        case "R20":
          return this.ok(req, await this.r20(req));
        case "R10":
          return this.ok(req, await this.r10(req));
        case "R11":
          return await this.r11(req, body);
        case "R12":
          return await this.r12(req, body);
        case "R13":
          return await this.r13(req, body);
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
        case "R19":
          return await this.r19(req, body);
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
      // O CMIaM só envia `identity`, e só entrega R17 e R06 em `preparing`, a quem anuncia
      // (doc 03 §4.1).
      accepted_features: [
        IDENTITY_FEATURE,
        CONTINGENCY_PREPARING_FEATURE,
        OFFBOARD_PREPARING_FEATURE,
        FIRST_ADMIN_FEATURE,
        ...((await this.portaAberta(organizationId)) ? [FIRST_ADMIN_OPEN_FEATURE] : []),
      ],
      server_time: new Date().toISOString(),
    };
  }

  private portaAberta(organizationId: string): Promise<boolean> {
    return withTenant(this.db, { organizationId, actorService: "cmiam" }, async (trx) => {
      return (await lerPorta(trx, organizationId)).aberta;
    });
  }

  // -------------------------------------------------------------------------------------------
  // R08 — estado das contas
  // -------------------------------------------------------------------------------------------

  private cursorKey(label = "cmiam-r08-cursor-v1"): Buffer {
    const secret = this.config.get<string>("AUTH_JWT_SECRET");
    if (!secret) throw new Error("AUTH_JWT_SECRET ausente");
    return createHmac("sha256", secret).update(label).digest();
  }

  private signHandoverCursor(
    organizationId: string,
    userId: string,
    after: { t: string; a: string },
  ): string {
    const payload = Buffer.from(
      JSON.stringify({ o: organizationId, u: userId, t: after.t, a: after.a }),
    ).toString("base64url");
    const mac = createHmac("sha256", this.cursorKey("cmiam-r09-cursor-v1"))
      .update(payload)
      .digest("base64url");
    return `${payload}.${mac}`;
  }

  /** Cursor de R09: assinado, preso ao tenant E à conta consultada. Adulterado ou de outra conta: `VALIDATION_FAILED`. */
  private readHandoverCursor(
    organizationId: string,
    userId: string,
    cursor: string,
  ): { itemType: HandoverItemType; itemId: string } {
    const [payload, mac, extra] = cursor.split(".");
    if (!payload || !mac || extra !== undefined) throw new MachineRequestError("VALIDATION_FAILED");
    const expected = createHmac("sha256", this.cursorKey("cmiam-r09-cursor-v1"))
      .update(payload)
      .digest();
    const given = Buffer.from(mac, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        o?: unknown;
        u?: unknown;
        t?: unknown;
        a?: unknown;
      };
      const type = HANDOVER_ITEM_TYPES.find((t) => t === parsed.t);
      if (parsed.o !== organizationId || parsed.u !== userId || !type || !isUuid(parsed.a)) {
        throw new Error("cursor");
      }
      return { itemType: type, itemId: parsed.a };
    } catch {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
  }

  private signCursor(organizationId: string, afterId: string, label?: string): string {
    const payload = Buffer.from(JSON.stringify({ o: organizationId, a: afterId })).toString(
      "base64url",
    );
    const mac = createHmac("sha256", this.cursorKey(label)).update(payload).digest("base64url");
    return `${payload}.${mac}`;
  }

  /** Cursor opaco, assinado pelo produto e preso ao tenant (doc 03 §2). Adulterado ou de outro tenant: `VALIDATION_FAILED`. */
  private readCursor(organizationId: string, cursor: string, label?: string): string {
    const [payload, mac, extra] = cursor.split(".");
    if (!payload || !mac || extra !== undefined) throw new MachineRequestError("VALIDATION_FAILED");
    const expected = createHmac("sha256", this.cursorKey(label)).update(payload).digest();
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

  /** `limit` (1..500) e `cursor` de R08 e R20: só esses dois, uma vez cada. */
  private pageParams(
    req: AuthenticatedMachineRequest,
    cursorLabel?: string,
  ): { limit: number; after: string | null } {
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
    const after = rawCursor === null ? null : this.readCursor(req.tenantId, rawCursor, cursorLabel);
    return { limit, after };
  }

  private async r08(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    const { limit, after } = this.pageParams(req);

    const { rows, sessions, parked } = await withTenant(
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
        // Itens que ficaram com a conta desligada por R06: inativa ou removida, a mesma regra de R09.
        const inactive = page
          .slice(0, limit)
          .filter((r) => r.status === "inativo" || r.status === "removido")
          .map((r) => r.id);
        return {
          rows: page,
          sessions: new Map(last.map((s) => [s.user_id, s.last_session_at])),
          parked: await countHandoverItemsForUsers(trx, inactive),
        };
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
        parked_item_count: parked.get(r.id) ?? 0,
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
  // R20 — carga por conta (só contagens por tipo de item de repasse)
  // -------------------------------------------------------------------------------------------

  /**
   * Contagem do que entraria num repasse (os tipos e o critério de `handover-items.ts`, os mesmos de
   * R06/R08/R09), por conta e por tipo. Nenhum identificador de item, nome, e-mail ou texto livre.
   * Conta removida fica de fora. Cursor com chave própria: um cursor de R08 não vale aqui.
   */
  private async r20(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    const { limit, after } = this.pageParams(req, R20_CURSOR_LABEL);
    const { page, counts } = await withTenant(
      this.db,
      { organizationId, actorService: "cmiam" },
      async (trx) => {
        let query = trx
          .selectFrom("users as u")
          .select("u.id")
          .where("u.organization_id", "=", organizationId)
          .where("u.status", "<>", "removido");
        if (after !== null) query = query.where("u.id", ">", after);
        const rows = await query
          .orderBy("u.id")
          .limit(limit + 1)
          .execute();
        const ids = rows.slice(0, limit).map((r) => r.id);
        return { page: rows, counts: await countHandoverItemsByTypeForUsers(trx, ids) };
      },
    );
    const hasMore = page.length > limit;
    const pageRows = page.slice(0, limit);
    const lastRow = pageRows[pageRows.length - 1];
    return {
      snapshot_at: new Date().toISOString(),
      next_cursor:
        hasMore && lastRow ? this.signCursor(organizationId, lastRow.id, R20_CURSOR_LABEL) : null,
      users: pageRows.map((r) => ({
        local_user_id: r.id,
        counts: Object.fromEntries(counts.get(r.id) ?? []),
      })),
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
    let rateLimitRetryAfter: number | undefined;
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
            await this.auditRefusal(req, key as string, err.code, err.details["reason"]);
          }
          if (err instanceof MachineRequestError && err.code === "RATE_LIMITED") {
            const seconds = Number(err.details["retry_after_sec"]);
            rateLimitRetryAfter = Number.isFinite(seconds) && seconds >= 1 ? seconds : 1;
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
    const retryAfterSec = (out as { retryAfterSec?: number }).retryAfterSec ?? rateLimitRetryAfter;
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
    entityTable = "iam_account_link",
  ): Promise<void> {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: ctx.organizationId,
        actor_user_id: ctx.adminUserId,
        action,
        entity_table: entityTable,
        entity_id: entityId,
        changes: this.auditChanges(req, key, extra),
        actor_service: "cmiam",
      })
      .execute();
  }

  /**
   * Resultado já gravado por esta chave (SEC-1, achados 2 e 4): o `replay` da auditoria da operação
   * que fez commit e perdeu a revogação de sessões depois. A repetição devolve o resultado ORIGINAL e
   * só refaz a revogação, em vez de reavaliar uma conta que já mudou (`unchanged`/`moved: 0`) e gravar
   * uma segunda auditoria.
   */
  private async priorResult(
    trx: Trx,
    organizationId: string,
    key: string,
    action: string,
  ): Promise<Record<string, unknown> | null> {
    const row = await trx
      .selectFrom("audit_log")
      .select("changes")
      .where("organization_id", "=", organizationId)
      .where("action", "=", action)
      .where(sql`changes->>'idempotency_key'`, "=", key)
      .orderBy("created_at", "desc")
      .limit(1)
      .executeTakeFirst();
    const replay = (row?.changes as { replay?: unknown } | undefined)?.replay;
    // resposta guardada que a eliminação do titular ocultou não serve de replay
    return typeof replay === "object" &&
      replay !== null &&
      !JSON.stringify(replay).includes("[oculto]")
      ? (replay as Record<string, unknown>)
      : null;
  }

  /** Recusa de proteção e chave reutilizada: alerta auditado, em transação própria (best effort). */
  private async auditRefusal(
    req: AuthenticatedMachineRequest,
    key: string | null,
    code: ErrorCode,
    reason?: unknown,
  ): Promise<void> {
    try {
      await withTenant(
        this.db,
        { organizationId: req.tenantId, actorService: "cmiam" },
        async (trx) => {
          const action = `cmiam.refused.${code.toLowerCase()}`;
          // O teto de R06 alerta os administradores UMA vez por hora, não a cada tentativa recusada.
          const alerted =
            code === "RATE_LIMITED"
              ? await trx
                  .selectFrom("audit_log")
                  .select("id")
                  .where("organization_id", "=", req.tenantId)
                  .where("action", "=", action)
                  .where("created_at", ">", new Date(Date.now() - 3_600_000))
                  .executeTakeFirst()
              : undefined;
          await this.audit(
            trx,
            req,
            { organizationId: req.tenantId, adminUserId: null },
            key,
            action,
            req.tenantId,
            {
              result: "refused",
              error_code: code,
              ...(typeof reason === "string" && { reason }),
            },
          );
          if (code === "RATE_LIMITED" && !alerted) {
            await alertarAdministradores(trx, req.tenantId, {
              title: "Teto de desligamentos pelo login único atingido",
              body: `A organização atingiu o teto de ${r06MaxPerHour()} desligamentos por hora pelo CMIaM; novos pedidos foram adiados e a fila do CMIaM repete depois.`,
              sourceTable: "organizations",
              sourceId: req.tenantId,
            });
          }
        },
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
    const admin = await this.findProductAdmin(trx, req);
    if (!admin) throw new MachineRequestError("ACTOR_NOT_PRODUCT_ADMIN", {}, false);
    return admin;
  }

  /** Mesma conferência sem recusar: o id local do administrador, ou `undefined` (auditoria de R02/R03/R07). */
  private async findProductAdmin(
    trx: Trx,
    req: AuthenticatedMachineRequest,
  ): Promise<string | undefined> {
    const external = req.actorHumanExternalId;
    // Porta aberta: o administrador reservado ainda não entrou, então não age como administrador.
    const admin =
      external && !(await lerPorta(trx, req.tenantId)).aberta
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
    return admin?.id;
  }

  /**
   * `first_admin` de R02/R05 (contrato 2B §4). Chame DENTRO da transação do negócio, com a trava
   * dos administradores tomada: recusa depois dela desfaz a reserva junto.
   */
  private async aplicarPrimeiroAdmin(
    trx: Trx,
    req: AuthenticatedMachineRequest,
    key: string,
    target: string,
    replaces: string | null,
  ): Promise<void> {
    const organizationId = req.tenantId;
    const porta = await lerPorta(trx, organizationId);
    if (!porta.aberta) {
      throw new MachineRequestError(
        "ACTOR_NOT_PRODUCT_ADMIN",
        { reason: "first_admin_closed" },
        false,
      );
    }
    if (porta.reservada === target) return;
    if (porta.reservada !== replaces) {
      throw new MachineRequestError(
        "ACTOR_NOT_PRODUCT_ADMIN",
        {
          reason: "first_admin_pending",
          ...(porta.reservada !== null && { pending_external_id: porta.reservada }),
        },
        false,
      );
    }
    // Troca: a anterior perde a administração e a conta fica inativa; o vínculo permanece.
    if (porta.reservada !== null) {
      const anterior = await this.loadLinkedUser(trx, porta.reservada);
      if (anterior) {
        await trx
          .updateTable("users")
          .set({
            role: "member",
            status: "inativo",
            deactivated_at: new Date().toISOString(),
            deactivation_reason: "first_admin_replaced",
          })
          .where("id", "=", anterior.user.id)
          .execute();
      }
    }
    await reservar(trx, organizationId, target);
    await this.audit(
      trx,
      req,
      { organizationId, adminUserId: null },
      key,
      porta.reservada === null ? "cmiam.first_admin.reserve" : "cmiam.first_admin.replace",
      organizationId,
      { result: "updated", external_id: target, replaced_external_id: porta.reservada },
      "iam_integration",
    );
  }

  private writeContext(req: AuthenticatedMachineRequest, organizationId: string) {
    return {
      organizationId,
      actorService: "cmiam" as const,
      actorContext: {
        actor_machine: {
          system: "cmiam",
          component: req.actorMachineComponent,
          trigger: req.trigger,
        },
        actor_human: { external_id: req.actorHumanExternalId },
      },
    };
  }

  /** Item recusado: o erro do catálogo no lugar do resultado; perder o lease aborta o pedido inteiro. */
  private failedItem(itemRef: string, err: MachineRequestError): Record<string, unknown> {
    if (err.code === "IDEMPOTENCY_IN_PROGRESS") throw err;
    return {
      item_ref: itemRef,
      outcome: "failed",
      error: {
        code: err.code,
        message: ITEM_MESSAGES[err.code] ?? "Item recusado.",
        retryable: false,
        details: typeof err.details["reason"] === "string" ? err.details : {},
      },
    };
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
  // R02 — provisão em lote
  // -------------------------------------------------------------------------------------------

  /**
   * Lote de 1 a 200 itens (doc 03, R02). Cria a conta local `ativo`, SEM senha, papel `member`, e o
   * vínculo `active` na mesma transação; cada item tem a sua, e a falha de um não desfaz os demais.
   * Não é `inviteUser`: aquele nasce `convite-pendente` com senha temporária e segue intacto.
   *
   * Ordem por item: vínculo existente (`unchanged` ou `EXTERNAL_ID_CONFLICT`), `ACCOUNT_LINK_CONFLICT`,
   * `EMAIL_CONFLICT`, depois o `assignment`. O e-mail é comparado por `lower(email)` em TODAS as
   * organizações e em `platform_operators` (`AuthService.emailEmUsoNaInstalacao`), com a MESMA
   * resposta nos três casos; e-mail existente nunca vincula. O corpo nunca define a organização.
   */
  private async r02(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "items", "first_admin"]);
    const items = requireBatch(body["items"]).map(parseR02Item);
    const firstAdmin = parseFirstAdmin(req, body["first_admin"]);
    if (
      firstAdmin &&
      (items.length !== 1 || items[0]!.permissionProfileId !== null || items[0]!.teamId !== null)
    ) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const item_result: Array<Record<string, unknown>> = [];
      for (const item of items) {
        item_result.push(
          await this.r02Item(req, { organizationId, key, fencingToken }, item, firstAdmin),
        );
      }
      const failed = item_result.filter((i) => i["outcome"] === "failed").length;
      return {
        summary: { total: items.length, succeeded: items.length - failed, failed },
        item_result,
      };
    });
  }

  private async r02Item(
    req: AuthenticatedMachineRequest,
    ctx: { organizationId: string; key: string; fencingToken: string },
    item: R02Item,
    firstAdmin: FirstAdmin | undefined,
  ): Promise<Record<string, unknown>> {
    const { organizationId, key, fencingToken } = ctx;
    try {
      const done = await withTenant(
        this.db,
        this.writeContext(req, organizationId),
        async (trx): Promise<{ outcome: R02Outcome; localUserId: string }> => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          if (firstAdmin) {
            await lockOrganizationAdmins(trx, organizationId);
            await this.aplicarPrimeiroAdmin(trx, req, key, item.externalId, firstAdmin.replaces);
          }
          await lockEmail(trx, item.email);

          const byExternal = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id"])
            .where("external_id", "=", item.externalId)
            .executeTakeFirst();
          if (byExternal) {
            const current = await trx
              .selectFrom("users")
              .select(["name", "email", "permission_profile_id", "team_id"])
              .where("id", "=", byExternal.local_user_id)
              .executeTakeFirst();
            const same =
              current !== undefined &&
              byExternal.account_link_id === item.accountLinkId &&
              current.name === item.name &&
              current.email.toLowerCase() === item.email &&
              current.permission_profile_id === item.permissionProfileId &&
              current.team_id === item.teamId;
            if (!same) throw new MachineRequestError("EXTERNAL_ID_CONFLICT");
            // Só preenche o que falta: um lote antigo reenviado não desfaz o que R03 já trouxe.
            if (item.identity) {
              await trx
                .updateTable("iam_account_link")
                .set(item.identity)
                .where("external_id", "=", item.externalId)
                .where("identity_status", "is", null)
                .execute();
            }
            return { outcome: "unchanged", localUserId: byExternal.local_user_id };
          }
          const byLinkId = await trx
            .selectFrom("iam_account_link")
            .select("account_link_id")
            .where("account_link_id", "=", item.accountLinkId)
            .executeTakeFirst();
          if (byLinkId) throw new MachineRequestError("ACCOUNT_LINK_CONFLICT");

          if (await this.auth.emailEmUsoNaInstalacao(trx, item.email)) {
            throw new MachineRequestError("EMAIL_CONFLICT");
          }
          await this.assertAssignment(trx, req, item.permissionProfileId, item.teamId);

          let localUserId: string;
          try {
            const user = await trx
              .insertInto("users")
              .values({
                organization_id: organizationId,
                email: item.email,
                name: item.name,
                role: "member",
                status: "ativo",
                team_id: item.teamId,
                permission_profile_id: item.permissionProfileId,
                is_master_email: false,
                // Sem `password_hash`: conta gerida entra pelo CMIaM, e a senha local nunca existiu.
                must_change_password: false,
              })
              .returning("id")
              .executeTakeFirstOrThrow();
            localUserId = user.id;
          } catch (err) {
            if ((err as { constraint?: string }).constraint === "users_org_email_key") {
              throw new MachineRequestError("EMAIL_CONFLICT");
            }
            throw err;
          }
          try {
            await trx
              .insertInto("iam_account_link")
              .values({
                organization_id: organizationId,
                account_link_id: item.accountLinkId,
                local_user_id: localUserId,
                external_id: item.externalId,
                status: "active",
                ...item.identity,
              })
              .execute();
          } catch (err) {
            const constraint = (err as { constraint?: string }).constraint;
            if (constraint === "iam_account_link_external_uq")
              throw new MachineRequestError("EXTERNAL_ID_CONFLICT");
            if (constraint === "iam_account_link_pkey")
              throw new MachineRequestError("ACCOUNT_LINK_CONFLICT");
            throw err;
          }
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId: (await this.findProductAdmin(trx, req)) ?? null },
            key,
            "cmiam.user.provision",
            item.accountLinkId,
            {
              result: "created",
              account_link_id: item.accountLinkId,
              external_id: item.externalId,
              local_user_id: localUserId,
              permission_profile_id: item.permissionProfileId,
              team_id: item.teamId,
            },
          );
          return { outcome: "created", localUserId };
        },
      );
      return {
        item_ref: item.itemRef,
        outcome: done.outcome,
        external_id: item.externalId,
        local_user_id: done.localUserId,
        account_link_id: item.accountLinkId,
      };
    } catch (err) {
      if (!(err instanceof MachineRequestError)) throw err;
      if (firstAdmin && PROTECTION_REFUSALS.has(err.code)) {
        await this.auditRefusal(req, key, err.code, err.details["reason"]);
      }
      return { ...this.failedItem(item.itemRef, err), external_id: item.externalId };
    }
  }

  /**
   * Perfil e equipe do `assignment`: existem NESTA organização, equipe ativa; perfil com capacidade
   * sensível só com chamador administrador do produto (a conta nasce `member` do mesmo jeito).
   */
  private async assertAssignment(
    trx: Trx,
    req: AuthenticatedMachineRequest,
    permissionProfileId: string | null,
    teamId: string | null,
  ): Promise<void> {
    if (permissionProfileId !== null) {
      const profile = isUuid(permissionProfileId)
        ? await trx
            .selectFrom("permission_profiles")
            .select("capabilities")
            .where("id", "=", permissionProfileId)
            .executeTakeFirst()
        : undefined;
      if (!profile) throw new MachineRequestError("ASSIGNMENT_INVALID");
      const caps = Array.isArray(profile.capabilities) ? profile.capabilities : [];
      if (isAdministrative(caps) && !(await this.findProductAdmin(trx, req))) {
        throw new MachineRequestError("ADMIN_SCOPE_REQUIRED");
      }
    }
    if (teamId !== null) {
      const team = isUuid(teamId)
        ? await trx
            .selectFrom("teams")
            .select("is_active")
            .where("id", "=", teamId)
            .executeTakeFirst()
        : undefined;
      if (!team?.is_active) throw new MachineRequestError("ASSIGNMENT_INVALID");
    }
  }

  // -------------------------------------------------------------------------------------------
  // R03 — alteração
  // -------------------------------------------------------------------------------------------

  /**
   * `changes` aceita `name`, `email` e `status` (só `"active"`, para reativar conta inativa). Ordem
   * das recusas (plano F4, regra 4): esquema, gatilho (`TRIGGER_NOT_ALLOWED`), vínculo ativo
   * (`ACCOUNT_LINK_NOT_FOUND`), conta removida (`USER_TERMINAL`), autor da reativação
   * (`REACTIVATION_NOT_ALLOWED`: precisa de `admin_action` E `actor_human` administrador, SALVO com
   * `reactivation_origin = "installation_admin"` no corpo: decisão do dono, 14/12/2026 — "um
   * administrador basta"; a barreira é a classe de chave `write` e a matriz de gatilho; o `actor_human`
   * e a origem vão para a auditoria),
   * e-mail da conta mestre (`MASTER_EMAIL_PROTECTED`), `EMAIL_CONFLICT`. Troca de e-mail revoga as
   * sessões da conta na mesma operação. Reativar não desfaz repasse; se a conta foi desligada por um
   * humano local (`deactivated_by_user_id`), a reativação alerta os administradores.
   */
  private async r03(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, [
      "idempotency_key",
      "changes",
      "reactivation_origin",
      "identity",
    ]);
    const identity = parseIdentity(body["identity"]);
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");
    const rawChanges = body["changes"];
    if (typeof rawChanges !== "object" || rawChanges === null || Array.isArray(rawChanges)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const c = rawChanges as Record<string, unknown>;
    const keys = Object.keys(c);
    // Com `identity`, `changes` pode vir vazio: só a situação da pessoa mudou.
    if (
      (keys.length === 0 && identity === undefined) ||
      keys.some((k) => k !== "name" && k !== "email" && k !== "status")
    ) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const name = c["name"] === undefined ? undefined : parseName(c["name"]);
    const email = c["email"] === undefined ? undefined : parseEmail(c["email"]);
    if (c["status"] !== undefined && c["status"] !== "active") {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const reactivate = c["status"] === "active";
    // `reactivation_origin` (CMIaM, 14/12/2026): opcional; só vale o literal `installation_admin` e só
    // junto de `changes.status = "active"`. Qualquer outro valor, ou o campo sem reativação, é esquema.
    const rawOrigin = body["reactivation_origin"];
    if (
      rawOrigin !== undefined &&
      (rawOrigin !== REACTIVATION_ORIGIN_INSTALLATION_ADMIN || !reactivate)
    ) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const installationAdminOrigin = rawOrigin === REACTIVATION_ORIGIN_INSTALLATION_ADMIN;
    // Sincronização de diretório nunca reativa conta (doc 03, R03).
    if (reactivate && req.trigger !== "admin_action") {
      throw new MachineRequestError("TRIGGER_NOT_ALLOWED");
    }

    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const done = await withTenant(
        this.db,
        this.writeContext(req, organizationId),
        async (trx): Promise<{ result: Record<string, unknown>; revokeUserId: string | null }> => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          if (email !== undefined) await lockEmail(trx, email);

          // Repetição de quem fez commit e perdeu a revogação: devolve o resultado original e refaz só a revogação.
          const prior = await this.priorResult(trx, organizationId, key, "cmiam.user.update");
          if (prior) {
            return {
              result: prior,
              revokeUserId:
                prior["sessions_revoked"] === true ? String(prior["local_user_id"]) : null,
            };
          }

          const link = await trx
            .selectFrom("iam_account_link")
            .select([
              "account_link_id",
              "local_user_id",
              "identity_status",
              "identity_mfa_enrolled",
              "identity_origin",
            ])
            .where("external_id", "=", externalId)
            .where("status", "=", "active")
            .executeTakeFirst();
          const user = link
            ? await trx
                .selectFrom("users")
                .select([
                  "id",
                  "name",
                  "email",
                  "status",
                  "is_master_email",
                  "deactivated_by_user_id",
                  "deactivation_reason",
                ])
                .where("id", "=", link.local_user_id)
                .forUpdate()
                .executeTakeFirst()
            : undefined;
          if (!link || !user) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");

          const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;
          if (reactivate && adminUserId === null && !installationAdminOrigin) {
            throw new MachineRequestError("REACTIVATION_NOT_ALLOWED", {}, false);
          }

          const emailChanges = email !== undefined && email !== user.email.toLowerCase();
          if (emailChanges) {
            if (user.is_master_email) throw new MachineRequestError("MASTER_EMAIL_PROTECTED");
            if (await this.auth.emailEmUsoNaInstalacao(trx, email, { ignorarUserId: user.id })) {
              throw new MachineRequestError("EMAIL_CONFLICT");
            }
          }
          const nameChanges = name !== undefined && name !== user.name;
          const reactivates = reactivate && user.status === "inativo";

          const changed: string[] = [];
          if (nameChanges) changed.push("name");
          if (emailChanges) changed.push("email");
          // "Devolver acesso" do mestre que o R06 manteve: a conta já está ativa, o que volta é a senha.
          // Só o administrador da instalação devolve; uma sincronização de diretório não tira a marca.
          const devolveAcesso =
            installationAdminOrigin &&
            (
              await trx
                .updateTable("iam_account_link")
                .set({ master_offboarded_at: null })
                .where("local_user_id", "=", user.id)
                .where("master_offboarded_at", "is not", null)
                .returning("account_link_id")
                .execute()
            ).length > 0;
          if (reactivates || devolveAcesso) changed.push("status");
          const status = reactivates ? "ativo" : user.status;
          const view = {
            external_id: externalId,
            local_user_id: user.id,
            changed_fields: changed,
            status: R03_STATUS[status] ?? "inactive",
          };
          const identityChanges =
            identity !== undefined &&
            (identity.identity_status !== link.identity_status ||
              identity.identity_mfa_enrolled !== link.identity_mfa_enrolled ||
              identity.identity_origin !== link.identity_origin);
          if (identityChanges) {
            await trx
              .updateTable("iam_account_link")
              .set(identity)
              .where("account_link_id", "=", link.account_link_id)
              .execute();
          }
          // `changed_fields` segue só com o que o contrato conhece (nome, e-mail, status).
          if (changed.length === 0 && !identityChanges) {
            return {
              result: { outcome: "unchanged", ...view, sessions_revoked: false },
              revokeUserId: null,
            };
          }
          // R06 grava `deactivated_by_user_id` com o administrador do pedido: só um motivo fora do
          // catálogo de R06 prova desligamento feito por um humano local (SEC-1, achado 5).
          // F4 (C5): quem prova a origem é `iam_event_outbox` (`local_deactivation`), gravado na mesma
          // transação do desligamento; `reactivateUser` apaga as colunas da linha de `users`.
          const localDeactivation = await wasLocallyDeactivated(trx, organizationId, user.id);
          const result = {
            outcome: "updated",
            ...view,
            sessions_revoked: emailChanges,
          };

          if (nameChanges || emailChanges || reactivates) {
            await trx
              .updateTable("users")
              .set({
                ...(nameChanges ? { name } : {}),
                ...(emailChanges ? { email } : {}),
                ...(reactivates
                  ? {
                      status: "ativo",
                      deactivated_at: null,
                      deactivated_by_user_id: null,
                      deactivation_reason: null,
                    }
                  : {}),
              })
              .where("id", "=", user.id)
              .execute();
          }
          if (reactivates) await clearLocalDeactivation(trx, organizationId, user.id);
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.user.update",
            link.account_link_id,
            {
              result: "updated",
              external_id: externalId,
              local_user_id: user.id,
              changed_fields: changed,
              ...(identityChanges ? { identity_updated: true } : {}),
              // Só o campo e o fato: nunca o valor antigo nem o novo (nome e e-mail são dado pessoal).
              reactivated_after_local_deactivation: reactivates && localDeactivation,
              ...(installationAdminOrigin ? { reactivation_origin: rawOrigin } : {}),
              replay: result,
            },
          );
          if (reactivates && localDeactivation) {
            await this.alertOrgAdmins(trx, organizationId, {
              title: "Conta desligada localmente foi reativada pelo CMIaM",
              body: `O CMIaM reativou a conta ${user.id}, que um administrador local havia desativado.`,
              accountLinkId: link.account_link_id,
            });
          }
          return { result, revokeUserId: emailChanges ? user.id : null };
        },
      );
      // Os guards resolvem a conta por e-mail: a sessão aberta com o e-mail antigo não vale mais. Só
      // DEPOIS do commit (SEC-1, achado 2): revogar antes deixava uma janela em que o login com o
      // e-mail antigo abria sessão nova que sobrevivia. Se falhar aqui, a chave é liberada e a
      // repetição devolve o resultado gravado e refaz a revogação.
      if (done.revokeUserId) {
        await this.auth.revogarSessoesDoUsuario(done.revokeUserId, MOTIVO_TROCA_DE_EMAIL);
      }
      return done.result;
    });
  }

  // -------------------------------------------------------------------------------------------
  // R04 — perfil e equipe
  // -------------------------------------------------------------------------------------------

  /**
   * Troca `permission_profile_id` e `team_id` da conta (os DOIS campos, como em R02). Ordem das
   * recusas (plano F4, regra 4, no que cabe ao CMCRM): esquema, vínculo (`ACCOUNT_LINK_NOT_FOUND`),
   * conta removida (`USER_TERMINAL`), `ASSIGNMENT_INVALID` (perfil ou equipe inexistente, de outra
   * organização, ou equipe INATIVA), `CATALOG_VERSION_MISMATCH` e, por último, `ADMIN_SCOPE_REQUIRED`.
   *
   * `expected_entry_version` é a versão do perfil atribuído e é obrigatória com perfil não nulo
   * (esquema: sem ela, `VALIDATION_FAILED`). Sem perfil e com equipe, ela é opcional e, se vier, vale
   * para a equipe (o gestor faz parte da entrada da equipe). A versão vem de `cmiam-catalog-entry.ts`,
   * a mesma função de R10.
   *
   * `ADMIN_SCOPE_REQUIRED`: perfil com capacidade sensível (`SENSITIVE_CAPABILITIES`) que a conta
   * ainda não tem, ou retirada de um que ela tem, SEM `actor_human` administrador do produto. Com ele
   * é aceito e o papel não muda (`member`); só R05 concede `org_admin`. Manter o mesmo perfil não é mudança.
   * A equipe que a conta já tem continua aceita mesmo inativa (reenviar o estado atual não é atribuir).
   * Sem `actor_human` obrigatório: nenhum item do CMCRM declara `full_view` (o perfil `legacy` não conta).
   */
  private async r04(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "expected_entry_version", "assignment"]);
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");
    const assignment = body["assignment"];
    if (
      typeof assignment !== "object" ||
      assignment === null ||
      Array.isArray(assignment) ||
      Object.keys(assignment).some((k) => k !== "permission_profile_id" && k !== "team_id") ||
      !("permission_profile_id" in assignment) ||
      !("team_id" in assignment)
    ) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const a = assignment as Record<string, unknown>;
    const profileId = a["permission_profile_id"] === null ? null : str(a["permission_profile_id"]);
    const teamId = a["team_id"] === null ? null : str(a["team_id"]);
    const expected = parseExpectedEntryVersion(body["expected_entry_version"]);
    if (profileId !== null && expected === undefined) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(this.db, this.writeContext(req, organizationId), async (trx) => {
        await this.assertFence(trx, organizationId, key, fencingToken);
        const found = await this.loadLinkedUser(trx, externalId);
        if (!found) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
        const { link, user } = found;
        if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");
        const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;

        const profile =
          profileId === null
            ? null
            : await this.requireProfileEntry(trx, organizationId, profileId);
        const team = teamId === null ? null : await this.loadTeamEntry(trx, organizationId, teamId);
        if (team && !team.is_active && teamId !== user.team_id) {
          throw new MachineRequestError("ASSIGNMENT_INVALID");
        }

        if (profile && expected !== permissionProfileEntryVersion(profile)) {
          throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
        }
        if (!profile && team && expected !== undefined && expected !== teamEntryVersion(team)) {
          throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
        }

        if (profileId !== user.permission_profile_id) {
          const current =
            user.permission_profile_id === null
              ? null
              : await this.loadProfileEntry(trx, organizationId, user.permission_profile_id);
          const grants = profile !== null && isAdministrative(profile.capabilities);
          const revokes = current !== null && isAdministrative(current.capabilities);
          if ((grants || revokes) && adminUserId === null) {
            throw new MachineRequestError("ADMIN_SCOPE_REQUIRED");
          }
        }

        const view = {
          external_id: externalId,
          local_user_id: user.id,
          assignment: { permission_profile_id: profileId, team_id: teamId },
        };
        if (profileId === user.permission_profile_id && teamId === user.team_id) {
          return { outcome: "unchanged", ...view };
        }
        await trx
          .updateTable("users")
          .set({ permission_profile_id: profileId, team_id: teamId })
          .where("id", "=", user.id)
          .execute();
        await this.audit(
          trx,
          req,
          { organizationId, adminUserId },
          key,
          "cmiam.user.assign",
          link.account_link_id,
          {
            result: "updated",
            external_id: externalId,
            local_user_id: user.id,
            permission_profile_id: profileId,
            team_id: teamId,
          },
        );
        return { outcome: "updated", ...view };
      }),
    );
  }

  // -------------------------------------------------------------------------------------------
  // R05 — permissão administrativa
  // -------------------------------------------------------------------------------------------

  /**
   * `is_admin` liga ou desliga `users.role = org_admin`. `role_id` é proibido no CMCRM;
   * `permission_profile_id` é opcional (perfil com capacidade administrativa; com ele,
   * `expected_entry_version` é obrigatória) e evita que `is_admin=false` deixe um `member` sem
   * perfil: a resposta traz `profile_assigned`.
   *
   * ORDEM (plano F4, regras 3 e 4): trava do tenant (a de `last-admin.ts`, ANTES da linha, como em
   * R06 e R16) → vínculo (`ACCOUNT_LINK_NOT_FOUND`) → `USER_TERMINAL` → `ACTOR_NOT_PRODUCT_ADMIN` →
   * `SELF_ACTION_FORBIDDEN` (o `external_id` do autor contra o do VÍNCULO do alvo, nunca
   * `actorUserId`) → `MASTER_EMAIL_PROTECTED` (só ao rebaixar) → `LAST_ADMIN_PROTECTED` (só quando
   * sai um administrador ativo) → `ASSIGNMENT_INVALID` → `CATALOG_VERSION_MISMATCH` → efeito.
   * Recusa não muda nada.
   *
   * O autor tem de ser OUTRO administrador ativo com vínculo, que por si só conta como "outro
   * administrador que entra": com a precondição cumprida, a trava de último administrador nunca
   * dispara por este caminho. Fica como defesa em profundidade (estado lido sob a trava, e o autor
   * é declarado pelo CMIaM, doc 03 §6: rastro, não barreira).
   *
   * Todo R05 que muda algo alerta os administradores do CMCRM (doc 03 §6), na mesma transação.
   */
  private async r05(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, [
      "idempotency_key",
      "is_admin",
      "permission_profile_id",
      "expected_entry_version",
      "first_admin",
    ]);
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");
    const isAdmin = body["is_admin"];
    if (typeof isAdmin !== "boolean") throw new MachineRequestError("VALIDATION_FAILED");
    const firstAdmin = parseFirstAdmin(req, body["first_admin"]);
    if (firstAdmin && !isAdmin) throw new MachineRequestError("VALIDATION_FAILED");
    const rawProfile = body["permission_profile_id"];
    const profileId = rawProfile === undefined || rawProfile === null ? null : str(rawProfile);
    const expected = parseExpectedEntryVersion(body["expected_entry_version"]);
    if (profileId !== null && expected === undefined) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(this.db, this.writeContext(req, organizationId), async (trx) => {
        await this.assertFence(trx, organizationId, key, fencingToken);
        await lockOrganizationAdmins(trx, organizationId);
        // Antes do vínculo: com a porta fechada a resposta é sempre `first_admin_closed`.
        if (firstAdmin) {
          await this.aplicarPrimeiroAdmin(trx, req, key, externalId, firstAdmin.replaces);
        }

        const found = await this.loadLinkedUser(trx, externalId);
        if (!found) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
        const { link, user } = found;
        if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");
        // Com `first_admin` o autor é o administrador da instalação do CMIaM: não precisa ter conta
        // aqui, e pode ser a própria pessoa escolhida.
        const adminUserId = firstAdmin ? null : await this.requireProductAdmin(trx, req);
        if (!firstAdmin && req.actorHumanExternalId === link.external_id) {
          throw new MachineRequestError("SELF_ACTION_FORBIDDEN");
        }
        const demotes = !isAdmin && user.role === "org_admin";
        if (demotes && user.is_master_email) {
          throw new MachineRequestError("MASTER_EMAIL_PROTECTED");
        }
        // Só um administrador ATIVO sai da contagem (`convite-pendente` não conta); e quem fica
        // precisa conseguir entrar (a mesma contagem de R06).
        if (
          demotes &&
          user.status === "ativo" &&
          !(await existsOtherActiveAdmin(trx, organizationId, user.id, { mustBeAbleToLogIn: true }))
        ) {
          throw new MachineRequestError("LAST_ADMIN_PROTECTED");
        }

        const profile =
          profileId === null
            ? null
            : await this.requireProfileEntry(trx, organizationId, profileId);
        if (profile) {
          if (!isAdmin && isAdministrative(profile.capabilities)) {
            throw new MachineRequestError("ASSIGNMENT_INVALID");
          }
          if (expected !== permissionProfileEntryVersion(profile)) {
            throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
          }
        } else if (demotes && user.permission_profile_id !== null) {
          // SEC-2, achado 2: `hasCapability` avalia o perfil também para `member`. Rebaixar sem
          // trazer um perfil não administrativo deixaria `ai.governance` e afins com quem deixou de
          // ser administrador (e R04 recusa trocar esse perfil depois: ADMIN_SCOPE_REQUIRED).
          const current = await this.loadProfileEntry(
            trx,
            organizationId,
            user.permission_profile_id,
          );
          if (current && isAdministrative(current.capabilities)) {
            throw new MachineRequestError("ASSIGNMENT_INVALID");
          }
        }

        const newRole = isAdmin ? "org_admin" : "member";
        const roleChanges = user.role !== newRole;
        const profileChanges = profileId !== null && profileId !== user.permission_profile_id;
        const profileAssigned = (profileId ?? user.permission_profile_id) !== null;
        const view = {
          external_id: externalId,
          local_user_id: user.id,
          is_admin: isAdmin,
          profile_assigned: profileAssigned,
        };
        // Escolhida de novo depois de uma troca: o R05 reativa.
        const reactivates = firstAdmin !== undefined && user.status === "inativo";
        if (!roleChanges && !profileChanges && !reactivates) {
          return { outcome: "unchanged", ...view };
        }

        await trx
          .updateTable("users")
          .set({
            ...(roleChanges ? { role: newRole } : {}),
            ...(profileChanges ? { permission_profile_id: profileId } : {}),
            ...(reactivates
              ? { status: "ativo", deactivated_at: null, deactivation_reason: null }
              : {}),
          })
          .where("id", "=", user.id)
          .execute();
        await this.audit(
          trx,
          req,
          { organizationId, adminUserId },
          key,
          "cmiam.user.admin",
          link.account_link_id,
          {
            result: "updated",
            external_id: externalId,
            local_user_id: user.id,
            is_admin: isAdmin,
            role_changed: roleChanges,
            permission_profile_id: profileChanges ? profileId : null,
          },
        );
        await this.alertOrgAdmins(trx, organizationId, {
          title: isAdmin
            ? "Permissão administrativa concedida pelo login único"
            : "Permissão administrativa retirada pelo login único",
          body: `O CMIaM ${isAdmin ? "concedeu" : "retirou"} a permissão de administrador da conta ${user.id}${
            profileChanges ? " e atribuiu um perfil de acesso" : ""
          }.`,
          accountLinkId: link.account_link_id,
        });
        return { outcome: "updated", ...view };
      }),
    );
  }

  /** O vínculo ativo e a conta dele, com a linha travada (`for update`). Chame DEPOIS da trava do tenant. */
  private async loadLinkedUser(trx: Trx, externalId: string) {
    const link = await trx
      .selectFrom("iam_account_link")
      .select(["account_link_id", "local_user_id", "external_id"])
      .where("external_id", "=", externalId)
      .where("status", "=", "active")
      .executeTakeFirst();
    if (!link) return undefined;
    const user = await trx
      .selectFrom("users")
      .select(["id", "role", "status", "is_master_email", "permission_profile_id", "team_id"])
      .where("id", "=", link.local_user_id)
      .forUpdate()
      .executeTakeFirst();
    return user ? { link, user } : undefined;
  }

  /** Perfil desta organização como entrada de catálogo; inexistente ou de outra organização: `null`. */
  private async loadProfileEntry(
    trx: Trx,
    organizationId: string,
    profileId: string,
  ): Promise<ProfileEntryRow | null> {
    const row = isUuid(profileId)
      ? await trx
          .selectFrom("permission_profiles")
          .select(["id", "slug", "name", "job_role", "is_system", "data_scope", "capabilities"])
          .where("id", "=", profileId)
          .where("organization_id", "=", organizationId)
          .executeTakeFirst()
      : undefined;
    return row
      ? { ...row, capabilities: Array.isArray(row.capabilities) ? row.capabilities : [] }
      : null;
  }

  private async requireProfileEntry(
    trx: Trx,
    organizationId: string,
    profileId: string,
  ): Promise<ProfileEntryRow> {
    const profile = await this.loadProfileEntry(trx, organizationId, profileId);
    if (!profile) throw new MachineRequestError("ASSIGNMENT_INVALID");
    return profile;
  }

  private async loadTeamEntry(
    trx: Trx,
    organizationId: string,
    teamId: string,
  ): Promise<TeamEntryRow> {
    const row = isUuid(teamId)
      ? await trx
          .selectFrom("teams")
          .select(["id", "name", "is_active", "manager_user_id"])
          .where("id", "=", teamId)
          .where("organization_id", "=", organizationId)
          .executeTakeFirst()
      : undefined;
    if (!row) throw new MachineRequestError("ASSIGNMENT_INVALID");
    return row;
  }

  // -------------------------------------------------------------------------------------------
  // R10 a R13 — catálogo de perfis e equipes (doc 03 R10–R13; doc 05 §7)
  // -------------------------------------------------------------------------------------------

  /**
   * R10: leitura. `entry_version` de cada entrada vem de `cmiam-catalog-entry.ts` (a função do SDK),
   * a mesma que R04, R05, R12 e R13 usam para conferir `expected_entry_version`. Não escreve.
   */
  private async r10(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    if (req.query.size > 0) throw new MachineRequestError("VALIDATION_FAILED");
    return withTenant(this.db, { organizationId: req.tenantId, actorService: "cmiam" }, (trx) =>
      readCatalog(trx, req.tenantId),
    );
  }

  /**
   * R11: cria perfil ou equipe. Perfil: o slug é GERADO (colisão, inclusive com perfil de sistema,
   * é `CATALOG_SLUG_CONFLICT`, nunca 500), `data_scope` nasce `own` (v-perfil: o perfil novo vê só
   * os registros próprios), enviar `data_scope` é `DATA_SCOPE_NOT_ALLOWED` e `slug`/`is_system` é
   * `VALIDATION_FAILED`. Capacidade administrativa exige `actor_human` administrador e alerta os
   * administradores. Equipe: o gestor precisa ser da organização e estar ativo.
   */
  private async r11(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "entry"]);
    const kind = catalogKind(req);
    const entry = recordOf(body["entry"]);
    const input =
      kind === "permission_profile" ? parseProfileCreate(entry) : parseTeamCreate(entry);

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(this.db, this.writeContext(req, organizationId), async (trx) => {
        await this.assertFence(trx, organizationId, key, fencingToken);
        if ("capabilities" in input) {
          const administrative = isAdministrative(input.capabilities);
          const adminUserId = administrative
            ? await this.requireProductAdmin(trx, req)
            : ((await this.findProductAdmin(trx, req)) ?? null);
          const created = await insertCustomProfile(trx, organizationId, {
            name: input.name,
            jobRole: input.jobTitle,
            capabilities: input.capabilities,
          });
          if (created.status === "slug_empty") throw new MachineRequestError("VALIDATION_FAILED");
          if (created.status === "slug_conflict") {
            throw new MachineRequestError("CATALOG_SLUG_CONFLICT");
          }
          const row = created.row;
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.catalog.create",
            row.id,
            {
              result: "created",
              kind,
              catalog_id: row.id,
              slug: row.slug,
              data_scope: "own",
              capabilities: input.capabilities,
            },
            "permission_profiles",
          );
          if (administrative) {
            await alertarAdministradores(trx, organizationId, {
              title: "Perfil com capacidade administrativa criado pelo login único",
              body: `O CMIaM criou o perfil ${row.id} com capacidade administrativa (${input.capabilities.filter((c) => SENSITIVE_CAPABILITIES.includes(c)).join(", ")}).`,
              sourceTable: "permission_profiles",
              sourceId: row.id,
            });
          }
          return {
            outcome: "created",
            kind,
            catalog_id: row.id,
            slug: row.slug,
            entry_version: permissionProfileEntryVersion({
              id: row.id,
              slug: row.slug,
              name: row.name,
              job_role: row.jobRole,
              is_system: false,
              data_scope: "own",
              capabilities: input.capabilities,
            }),
          };
        }

        const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;
        if (input.managerUserId !== null && !(await isValidTeamManager(trx, input.managerUserId))) {
          throw new MachineRequestError("VALIDATION_FAILED");
        }
        const team = await trx
          .insertInto("teams")
          .values({
            organization_id: organizationId,
            name: input.name,
            description: input.description,
            manager_user_id: input.managerUserId,
          })
          .returning(["id", "name", "is_active", "manager_user_id"])
          .executeTakeFirstOrThrow();
        await this.audit(
          trx,
          req,
          { organizationId, adminUserId },
          key,
          "cmiam.catalog.create",
          team.id,
          { result: "created", kind, catalog_id: team.id },
          "teams",
        );
        return {
          outcome: "created",
          kind,
          catalog_id: team.id,
          entry_version: teamEntryVersion(team),
        };
      }),
    );
  }

  /**
   * R12: edita perfil ou equipe sob `expected_entry_version`.
   *
   * Perfil: só `name` e `capabilities` mudam; `slug`, `data_scope` e `job_title` em `changes` são
   * `CATALOG_ENTRY_PROTECTED`. Os 5 perfis de sistema são editáveis em nome e capacidades (D-13), SÓ
   * com `actor_human` administrador do CMCRM (senão `ACTOR_NOT_PRODUCT_ADMIN`) e com registro na
   * auditoria; `slug` e `data_scope` não mudam, então o recorte de dados do perfil não muda. Em perfil
   * personalizado, acrescentar capacidade administrativa também exige o administrador, e todo
   * acréscimo administrativo alerta os administradores (doc 03 §6).
   *
   * NUNCA toma a trava de último administrador (plano F4, regra 3): no CMCRM o administrador é
   * `users.role = org_admin`, e nenhuma edição de perfil muda papel de ninguém.
   *
   * Ordem (regra 4, no que cabe aqui): esquema → entrada inexistente → entrada protegida →
   * `ACTOR_NOT_PRODUCT_ADMIN` → `CATALOG_VERSION_MISMATCH` → efeito.
   */
  private async r12(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "expected_entry_version", "changes"]);
    const kind = catalogKind(req);
    const expected = parseExpectedEntryVersion(body["expected_entry_version"]);
    if (expected === undefined) throw new MachineRequestError("VALIDATION_FAILED");
    const changes = recordOf(body["changes"]);
    const edit =
      kind === "permission_profile" ? parseProfileChanges(changes) : parseTeamChanges(changes);
    const catalogId = req.pathParams["catalog_id"];

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(this.db, this.writeContext(req, organizationId), async (trx) => {
        await this.assertFence(trx, organizationId, key, fencingToken);
        if (!isUuid(catalogId)) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");

        if ("protectedKeys" in edit) {
          const row = await readProfile(trx, organizationId, catalogId, true);
          if (!row) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");
          if (edit.protectedKeys.length > 0) {
            throw new MachineRequestError("CATALOG_ENTRY_PROTECTED");
          }
          const nextCapabilities = edit.capabilities ?? row.capabilities;
          const added = addedAdministrative(row.capabilities, nextCapabilities);
          // SEC-2, achado 4: retirar capacidade administrativa muda o que quem usa o perfil pode
          // fazer tanto quanto acrescentar; a mesma exigência vale para os dois sentidos.
          const removed = addedAdministrative(nextCapabilities, row.capabilities);
          const adminUserId =
            row.is_system || added.length > 0 || removed.length > 0
              ? await this.requireProductAdmin(trx, req)
              : ((await this.findProductAdmin(trx, req)) ?? null);
          if (expected !== permissionProfileEntryVersion(row)) {
            throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
          }
          const next = { ...row, name: edit.name ?? row.name, capabilities: nextCapabilities };
          const view = { kind, catalog_id: row.id };
          const sameCapabilities =
            [...row.capabilities].sort().join("\u0000") ===
            [...nextCapabilities].sort().join("\u0000");
          if (next.name === row.name && sameCapabilities) {
            return { outcome: "unchanged", ...view, entry_version: expected };
          }
          await trx
            .updateTable("permission_profiles")
            .set({
              name: next.name,
              capabilities: JSON.stringify(nextCapabilities),
              updated_at: new Date().toISOString(),
            })
            .where("id", "=", row.id)
            .execute();
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.catalog.update",
            row.id,
            {
              result: "updated",
              ...view,
              is_system: row.is_system,
              name_changed: next.name !== row.name,
              capabilities_added: nextCapabilities.filter((c) => !row.capabilities.includes(c)),
              capabilities_removed: row.capabilities.filter((c) => !nextCapabilities.includes(c)),
              slug: row.slug,
              data_scope: row.data_scope,
            },
            "permission_profiles",
          );
          if (added.length > 0) {
            await alertarAdministradores(trx, organizationId, {
              title: "Capacidade administrativa concedida a um perfil pelo login único",
              body: `O CMIaM acrescentou ${added.join(", ")} ao perfil ${row.id}.`,
              sourceTable: "permission_profiles",
              sourceId: row.id,
            });
          }
          return {
            outcome: "updated",
            ...view,
            entry_version: permissionProfileEntryVersion(next),
          };
        }

        const row = await readTeam(trx, organizationId, catalogId, true);
        if (!row) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");
        const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;
        if (expected !== teamEntryVersion(row)) {
          throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
        }
        if (
          edit.managerUserId !== undefined &&
          edit.managerUserId !== null &&
          edit.managerUserId !== row.manager_user_id &&
          !(await isValidTeamManager(trx, edit.managerUserId))
        ) {
          throw new MachineRequestError("VALIDATION_FAILED");
        }
        const next = {
          ...row,
          name: edit.name ?? row.name,
          description: edit.description === undefined ? row.description : edit.description,
          is_active: edit.isActive ?? row.is_active,
          manager_user_id:
            edit.managerUserId === undefined ? row.manager_user_id : edit.managerUserId,
        };
        const view = { kind, catalog_id: row.id };
        if (
          next.name === row.name &&
          next.description === row.description &&
          next.is_active === row.is_active &&
          next.manager_user_id === row.manager_user_id
        ) {
          return { outcome: "unchanged", ...view, entry_version: expected };
        }
        await trx
          .updateTable("teams")
          .set({
            name: next.name,
            description: next.description,
            is_active: next.is_active,
            manager_user_id: next.manager_user_id,
            updated_at: new Date().toISOString(),
          })
          .where("id", "=", row.id)
          .execute();
        await this.audit(
          trx,
          req,
          { organizationId, adminUserId },
          key,
          "cmiam.catalog.update",
          row.id,
          { result: "updated", ...view },
          "teams",
        );
        return { outcome: "updated", ...view, entry_version: teamEntryVersion(next) };
      }),
    );
  }

  /**
   * R13: exclui perfil ou equipe sob `expected_entry_version`. Perfil de sistema: `CATALOG_ENTRY_PROTECTED`.
   * Perfil com conta atribuída: `CATALOG_ENTRY_IN_USE`. Equipe com pessoa vinculada OU com meta de
   * venda: `CATALOG_ENTRY_IN_USE`: as metas (`sales_targets.team_id`, `ON DELETE CASCADE`) nunca são
   * apagadas pela exclusão da equipe (`team-rules.ts` explica por que recusar e não preservar). A
   * linha fica travada durante a decisão. Ordem: entrada → protegida → versão → em uso → efeito.
   */
  private async r13(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "expected_entry_version"]);
    const kind = catalogKind(req);
    const expected = parseExpectedEntryVersion(body["expected_entry_version"]);
    if (expected === undefined) throw new MachineRequestError("VALIDATION_FAILED");
    const catalogId = req.pathParams["catalog_id"];

    return this.idempotent(req, body, ({ organizationId, key, fencingToken }) =>
      withTenant(this.db, this.writeContext(req, organizationId), async (trx) => {
        await this.assertFence(trx, organizationId, key, fencingToken);
        if (!isUuid(catalogId)) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");
        const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;
        const view = { kind, catalog_id: catalogId };

        if (kind === "permission_profile") {
          const row = await readProfile(trx, organizationId, catalogId, true);
          if (!row) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");
          if (row.is_system) throw new MachineRequestError("CATALOG_ENTRY_PROTECTED");
          if (expected !== permissionProfileEntryVersion(row)) {
            throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
          }
          const inUse = await trx
            .selectFrom("users")
            .select("id")
            .where("permission_profile_id", "=", row.id)
            .where("status", "!=", "removido")
            .executeTakeFirst();
          if (inUse) throw new MachineRequestError("CATALOG_ENTRY_IN_USE", { reason: "users" });
          await trx.deleteFrom("permission_profiles").where("id", "=", row.id).execute();
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId },
            key,
            "cmiam.catalog.delete",
            row.id,
            { result: "deleted", ...view, slug: row.slug },
            "permission_profiles",
          );
          return { outcome: "updated", ...view, deleted: true };
        }

        const row = await readTeam(trx, organizationId, catalogId, true);
        if (!row) throw new MachineRequestError("CATALOG_ENTRY_NOT_FOUND");
        if (expected !== teamEntryVersion(row)) {
          throw new MachineRequestError("CATALOG_VERSION_MISMATCH");
        }
        if ((await countTeamMembers(trx, row.id)) > 0) {
          throw new MachineRequestError("CATALOG_ENTRY_IN_USE", { reason: "members" });
        }
        if ((await countTeamSalesTargets(trx, row.id)) > 0) {
          throw new MachineRequestError("CATALOG_ENTRY_IN_USE", { reason: "sales_targets" });
        }
        await trx.deleteFrom("teams").where("id", "=", row.id).execute();
        await this.audit(
          trx,
          req,
          { organizationId, adminUserId },
          key,
          "cmiam.catalog.delete",
          row.id,
          { result: "deleted", ...view },
          "teams",
        );
        return { outcome: "updated", ...view, deleted: true };
      }),
    );
  }

  // -------------------------------------------------------------------------------------------
  // R07 — revogação de sessões
  // -------------------------------------------------------------------------------------------

  /**
   * Revoga TODAS as sessões da conta (refresh e access) por `AuthService.revogarSessoesDoUsuario`: o
   * refresh deixa de funcionar na hora; o access já emitido cai pelo cache de revogação do guard, em
   * 0 s com um processo da API e até 5 s com vários (janela declarada, doc 03 R07). Vale também para
   * a sessão limitada de contingência (mesma tabela). Conta inativa também tem as sessões revogadas;
   * removida é `USER_TERMINAL`. A conta continua como estava: não desliga, não desvincula.
   */
  private async r07(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "reason_code"]);
    const reason = body["reason_code"];
    if (typeof reason !== "string" || !R07_REASONS.has(reason)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");

    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const done = await withTenant(
        this.db,
        this.writeContext(req, organizationId),
        async (trx) => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          const link = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id"])
            .where("external_id", "=", externalId)
            .where("status", "=", "active")
            .executeTakeFirst();
          const user = link
            ? await trx
                .selectFrom("users")
                .select(["id", "status"])
                .where("id", "=", link.local_user_id)
                .executeTakeFirst()
            : undefined;
          if (!link || !user) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");

          const effectiveAt = new Date().toISOString();
          await this.audit(
            trx,
            req,
            { organizationId, adminUserId: (await this.findProductAdmin(trx, req)) ?? null },
            key,
            "cmiam.sessions.revoke",
            link.account_link_id,
            {
              result: "updated",
              external_id: externalId,
              local_user_id: user.id,
              reason_code: reason,
            },
          );
          return {
            userId: user.id,
            result: {
              outcome: "updated",
              external_id: externalId,
              local_user_id: user.id,
              effective_at: effectiveAt,
            },
          };
        },
      );
      // Depois do commit, fora da transação (SEC-1, achado 1): `revogarSessoesDoUsuario` usa outra
      // conexão do pool. Falhar aqui libera a chave e a repetição revoga de novo (idempotente).
      await this.auth.revogarSessoesDoUsuario(done.userId, `cmiam-${reason}`);
      return done.result;
    });
  }

  // -------------------------------------------------------------------------------------------
  // R06 — desligamento com repasse
  // -------------------------------------------------------------------------------------------

  /**
   * Desliga a conta ligada a `external_id` e repassa os itens dela (doc 03, R06). ORDEM, numa só
   * transação: fence → trava do tenant (`pg_advisory_xact_lock(hashtext(organization_id))`, a mesma
   * de R16 e do desligamento local) → teto por hora → validação na ordem única da regra 4
   * (`ACCOUNT_LINK_NOT_FOUND`, `USER_TERMINAL`, `SELF_ACTION_FORBIDDEN`, conta mestre,
   * `LAST_ADMIN_PROTECTED`) → grava `inativo` → repasse por tipo (um savepoint por tipo) → auditoria
   * e alerta → COMMIT. SÓ DEPOIS do commit as sessões são revogadas: uma recusa não muda nada, nem
   * as sessões, e o guard já recusa a conta inativa na requisição seguinte, então não há janela.
   * Se a revogação falhar depois do commit a chave é liberada, a repetição acha a conta inativa e
   * derruba as sessões de novo (`account_status: "unchanged"`).
   *
   * - `ACTOR_NOT_PRODUCT_ADMIN` não vale aqui (não está nos erros de R06): o autodesligamento compara
   *   `actor_human.external_id` com o `external_id` do VÍNCULO do alvo, e a proteção do último
   *   administrador é a barreira real.
   * - Destino inválido ou ausente NUNCA recusa: desliga e deixa os itens `parked` (`no_target`,
   *   `target_invalid`, `transfer_error`). Repetir R06 com nova chave e um destino válido move o que
   *   ficou, com a conta já inativa.
   * - Conta mestre (D-6): derruba as sessões, MANTÉM a conta, não repassa nada, alerta e responde
   *   `master_transfer_required`. Conclui-se repetindo R06 (nova chave) depois de `POST /users/:id/master`.
   * - Tira o verificador de contingência da conta (`iam_contingency_credential`): o login de
   *   contingência já recusa conta inativa, e reativar a conta exige material novo por R17.
   * - Teto: `CMIAM_R06_MAX_PER_HOUR` (padrão 30) desligamentos por organização na última hora,
   *   contados pela auditoria na própria transação (exato entre processos); acima, `RATE_LIMITED` com
   *   `Retry-After`, recusa auditada e alerta (um por hora).
   */
  private async r06(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key", "reason_code", "handover"]);
    const reason = body["reason_code"];
    if (typeof reason !== "string" || !R06_REASONS.has(reason)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const handover = body["handover"];
    if (
      typeof handover !== "object" ||
      handover === null ||
      Array.isArray(handover) ||
      Object.keys(handover).some((k) => k !== "target_local_user_id") ||
      !("target_local_user_id" in handover)
    ) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const rawTarget = (handover as Record<string, unknown>)["target_local_user_id"];
    const targetLocalUserId = rawTarget === null ? null : str(rawTarget);
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");

    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const done = await withTenant(
        this.db,
        this.writeContext(req, organizationId),
        async (trx) => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          await lockOrganizationAdmins(trx, organizationId);
          // Repetição de quem fez commit e perdeu a revogação: devolve o resultado ORIGINAL e refaz só a
          // revogação — sem segunda auditoria, sem gastar o teto de novo (SEC-1, achado 4).
          const prior = await this.priorResult(trx, organizationId, key, R06_ACTION);
          if (prior) return { userId: String(prior["local_user_id"]), result: prior };
          await this.assertOffboardRate(trx, organizationId);

          const link = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id", "external_id"])
            .where("external_id", "=", externalId)
            .where("status", "=", "active")
            .executeTakeFirst();
          const user = link
            ? await trx
                .selectFrom("users")
                .select(["id", "role", "status", "is_master_email"])
                .where("id", "=", link.local_user_id)
                // Trava a linha: R03 de reativação concorrente não pode deixar a conta `ativo` com os
                // itens já repassados e as sessões revogadas (SEC-1, achado 3).
                .forUpdate()
                .executeTakeFirst()
            : undefined;
          if (!link || !user) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          if (user.status === "removido") throw new MachineRequestError("USER_TERMINAL");
          // Autoação: o `external_id` do autor contra o do VÍNCULO do alvo (nunca `actorUserId`).
          if (req.actorHumanExternalId && req.actorHumanExternalId === link.external_id) {
            throw new MachineRequestError("SELF_ACTION_FORBIDDEN");
          }
          const adminUserId = (await this.findProductAdmin(trx, req)) ?? null;
          const ctx = { organizationId, adminUserId };
          // Desligada a pessoa reservada como primeira administradora: a escolha fica livre.
          if ((await lerPorta(trx, organizationId)).reservada === externalId) {
            await reservar(trx, organizationId, null);
          }

          if (user.is_master_email && user.status !== "inativo") {
            // SEC-2, achado 6: a conta fica, mas o CMIaM a desligou — os códigos CRM-... e as
            // liberações não podem sobreviver a isso (mesma regra 9 do ramo normal abaixo).
            await trx
              .deleteFrom("iam_contingency_credential")
              .where("organization_id", "=", organizationId)
              .where("local_user_id", "=", user.id)
              .execute();
            await invalidarAcessoDeContingencia(trx, organizationId, user.id);
            // A conta continua ativa: a marca é o que barra a senha dela fora da janela.
            await trx
              .updateTable("iam_account_link")
              .set({ master_offboarded_at: new Date().toISOString() })
              .where("account_link_id", "=", link.account_link_id)
              .execute();
            const retained = {
              external_id: externalId,
              local_user_id: user.id,
              account_status: "unchanged",
              master_retained: true,
              master_transfer_required: true,
              sessions_revoked: true,
              summary: { moved: 0, parked: 0 },
              alert_raised: true,
              item_result: [],
            };
            await this.audit(trx, req, ctx, key, R06_ACTION, link.account_link_id, {
              result: "master_retained",
              external_id: externalId,
              local_user_id: user.id,
              reason_code: reason,
              account_status: "unchanged",
              replay: retained,
            });
            await this.alertOrgAdmins(trx, organizationId, {
              title: "Titular do e-mail mestre desligado pelo login único",
              body: `O CMIaM pediu o desligamento da conta ${user.id}, titular do e-mail mestre (motivo: ${reason}). As sessões foram encerradas, a conta foi mantida e nada foi repassado. Indique o novo titular para concluir.`,
              accountLinkId: link.account_link_id,
            });
            return { userId: user.id, result: retained };
          }

          if (
            user.role === "org_admin" &&
            user.status === "ativo" &&
            !(await existsOtherActiveAdmin(trx, organizationId, user.id, {
              mustBeAbleToLogIn: true,
            }))
          ) {
            throw new MachineRequestError("LAST_ADMIN_PROTECTED");
          }

          // Daqui em diante quem barra é `status = inativo`; a marca do mestre sai, para a
          // reativação da conta valer.
          await trx
            .updateTable("iam_account_link")
            .set({ master_offboarded_at: null })
            .where("local_user_id", "=", user.id)
            .execute();
          const deactivates = user.status !== "inativo";
          if (deactivates) {
            await trx
              .updateTable("users")
              .set({
                status: "inativo",
                deactivated_at: new Date().toISOString(),
                deactivated_by_user_id: adminUserId,
                deactivation_reason: reason,
              })
              .where("id", "=", user.id)
              .execute();
          }
          await trx
            .deleteFrom("iam_contingency_credential")
            .where("organization_id", "=", organizationId)
            .where("local_user_id", "=", user.id)
            .execute();
          // Regra 9 do plano F4: R06 invalida os códigos CRM-... e as liberações da conta.
          await invalidarAcessoDeContingencia(trx, organizationId, user.id);

          const destinationValid =
            targetLocalUserId !== null &&
            (await checkHandoverDestination(trx, organizationId, user.id, targetLocalUserId)).ok;
          const results = await moveHandoverItems(trx, {
            organizationId,
            fromUserId: user.id,
            toUserId: targetLocalUserId,
            destinationValid,
          });
          const moved = results.reduce((n, r) => n + r.movedCount, 0);
          const parked = results.reduce((n, r) => n + r.parkedCount, 0);

          const result = {
            external_id: externalId,
            local_user_id: user.id,
            account_status: deactivates ? "inactive" : "unchanged",
            sessions_revoked: true,
            summary: { moved, parked },
            alert_raised: parked > 0,
            item_result: results.map((r) => ({
              item_ref: r.itemType,
              outcome: r.outcome,
              moved_count: r.movedCount,
              parked_count: r.parkedCount,
              ...(r.parkedReason ? { parked_reason: r.parkedReason } : {}),
            })),
          };
          await this.audit(trx, req, ctx, key, R06_ACTION, link.account_link_id, {
            result: "updated",
            external_id: externalId,
            local_user_id: user.id,
            reason_code: reason,
            account_status: result.account_status,
            moved,
            parked,
            replay: result,
          });
          if (parked > 0) {
            await this.alertOrgAdmins(trx, organizationId, {
              title: "Itens do usuário desligado ficaram sem responsável",
              body: `Depois do desligamento da conta ${user.id} pelo login único, ${parked} item(ns) continuam com ela (sem destino válido). Indique um destino para repassar.`,
              accountLinkId: link.account_link_id,
            });
          }
          return { userId: user.id, result };
        },
      );
      // Depois do commit (a conta já está inativa): uma falha aqui libera a chave e a repetição refaz.
      await this.auth.revogarSessoesDoUsuario(done.userId, MOTIVO_DESLIGAMENTO);
      return done.result;
    });
  }

  /** Teto de R06 por organização/hora, contado pela auditoria sob a trava do tenant; `RATE_LIMITED` com `Retry-After`. */
  private async assertOffboardRate(trx: Trx, organizationId: string): Promise<void> {
    const { rows } = await sql<{ n: string; retry: string | null }>`
      select count(*)::text as n,
             ceil(extract(epoch from (min(created_at) + interval '1 hour' - now())))::text as retry
      from audit_log
      where organization_id = ${organizationId} and action = ${R06_ACTION}
        and changes->>'account_status' = 'inactive'
        and created_at > now() - interval '1 hour'`.execute(trx);
    if (Number(rows[0]?.n ?? 0) >= r06MaxPerHour()) {
      throw new MachineRequestError("RATE_LIMITED", {
        retry_after_sec: Math.max(1, Number(rows[0]?.retry ?? 1)),
      });
    }
  }

  // -------------------------------------------------------------------------------------------
  // R19 — eliminação de dados pessoais
  // -------------------------------------------------------------------------------------------

  /**
   * Elimina os dados pessoais da conta ligada a `external_id` (doc 03, R19; estado terminal). O núcleo
   * é o MESMO da eliminação local (`eraseUserAccount`): anonimiza a linha, tira a credencial e apaga o
   * `iam_*` da conta (vínculo e verificador) NA MESMA transação. Ordem da regra 4 do plano F4: fence →
   * trava do tenant → vínculo (`ACCOUNT_LINK_NOT_FOUND`) → `USER_TERMINAL` (aqui, `unchanged`) →
   * `ACTOR_NOT_PRODUCT_ADMIN` → conta mestre (`MASTER_EMAIL_PROTECTED`) → último administrador
   * (`LAST_ADMIN_PROTECTED`) → efeito. Recusa não muda nada, nem as sessões.
   *
   * - Depois do commit: derruba as sessões e apaga a trilha de `users` por titular
   *   (`entity_id = local_user_id`, role `cmcrm_retention`). Se falhar, a chave é liberada e a
   *   repetição devolve o resultado gravado e refaz só esses dois passos.
   * - Repetir R19 (mesma chave OU outra) responde `unchanged`: com outra chave o vínculo já não
   *   existe, então a conta é achada pela auditoria da primeira eliminação (só ids).
   * - Não grava `local_erasure`: o evento é do que parte do PRODUTO. Aqui a eliminação veio do CMIaM
   *   (D-15). Não elimina no outro produto: não há outro lado a avisar.
   */
  private async r19(req: AuthenticatedMachineRequest, bytes: Uint8Array): Promise<MachineResponse> {
    const body = parseJsonBody(bytes, ["idempotency_key"]);
    const externalId = req.pathParams["external_id"];
    if (!isUuid(externalId)) throw new MachineRequestError("VALIDATION_FAILED");

    return this.idempotent(req, body, async ({ organizationId, key, fencingToken }) => {
      const done = await withTenant(
        this.db,
        this.writeContext(req, organizationId),
        async (trx) => {
          await this.assertFence(trx, organizationId, key, fencingToken);
          await lockOrganizationAdmins(trx, organizationId);
          const prior = await this.priorResult(trx, organizationId, key, R19_ACTION);
          if (prior) {
            return { userId: String(prior["local_user_id"]), accountLinkId: null, result: prior };
          }

          const link = await trx
            .selectFrom("iam_account_link")
            .select(["account_link_id", "local_user_id", "external_id"])
            .where("external_id", "=", externalId)
            .where("status", "=", "active")
            .executeTakeFirst();
          if (!link) {
            // Repetição com chave nova: o vínculo saiu na primeira eliminação.
            const erased = await trx
              .selectFrom("audit_log")
              .select(sql<string>`changes->>'local_user_id'`.as("local_user_id"))
              .where("organization_id", "=", organizationId)
              .where("action", "=", R19_ACTION)
              .where(sql`changes->>'external_id'`, "=", externalId)
              .where(sql`changes->>'outcome'`, "=", "erased")
              .limit(1)
              .executeTakeFirst();
            if (!erased) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
            return {
              userId: erased.local_user_id,
              accountLinkId: null,
              result: {
                external_id: externalId,
                local_user_id: erased.local_user_id,
                outcome: "unchanged",
                sessions_revoked: true,
              },
            };
          }
          const user = await trx
            .selectFrom("users")
            .select(["id", "role", "status", "is_master_email", "organization_id"])
            .where("id", "=", link.local_user_id)
            .forUpdate()
            .executeTakeFirst();
          if (!user) throw new MachineRequestError("ACCOUNT_LINK_NOT_FOUND");
          const adminUserId = await this.requireProductAdmin(trx, req);
          const ctx = { organizationId, adminUserId };

          if (user.status === "removido") {
            // Conta já eliminada por outro caminho que deixou o vínculo: só termina de apagar o `iam_*`.
            await trx
              .deleteFrom("iam_account_link")
              .where("organization_id", "=", organizationId)
              .where("local_user_id", "=", user.id)
              .execute();
            await trx
              .deleteFrom("iam_contingency_credential")
              .where("organization_id", "=", organizationId)
              .where("local_user_id", "=", user.id)
              .execute();
            await invalidarAcessoDeContingencia(trx, organizationId, user.id, {
              apagarLiberacoes: true,
            });
            const result = {
              external_id: externalId,
              local_user_id: user.id,
              outcome: "unchanged",
              sessions_revoked: true,
            };
            return { userId: user.id, accountLinkId: link.account_link_id, result };
          }
          if (user.is_master_email) throw new MachineRequestError("MASTER_EMAIL_PROTECTED");
          if (
            user.role === "org_admin" &&
            user.status === "ativo" &&
            !(await existsOtherActiveAdmin(trx, organizationId, user.id, {
              mustBeAbleToLogIn: true,
            }))
          ) {
            throw new MachineRequestError("LAST_ADMIN_PROTECTED");
          }

          await eraseUserAccount(trx, {
            organizationId,
            userId: user.id,
            actorUserId: adminUserId,
            replacementManagerId: null,
          });
          const result = {
            external_id: externalId,
            local_user_id: user.id,
            outcome: "erased",
            sessions_revoked: true,
          };
          // Só ids e códigos. `entity_id` é o do vínculo (que acabou de sair): a trilha purgada é a
          // de `users`, por `local_user_id`, e esta auditoria é o que PROVA a operação depois dela.
          await this.audit(trx, req, ctx, key, R19_ACTION, link.account_link_id, {
            result: "updated",
            outcome: "erased",
            external_id: externalId,
            local_user_id: user.id,
            replay: result,
          });
          return { userId: user.id, accountLinkId: link.account_link_id, result };
        },
      );
      // Depois do commit: a conta já não entra. Falhar aqui libera a chave e a repetição refaz.
      await this.auth.revogarSessoesDoUsuario(done.userId, MOTIVO_ELIMINACAO);
      // SEC-2, achado 5: eliminação completa — a trilha por `entity_id`, a que cita a conta em
      // `changes` (R02 a R07) e a do vínculo. Só a auditoria do próprio R19 fica (prova a operação).
      await this.auditPurger.purge(organizationId, done.userId, {
        accountLinkId: done.accountLinkId,
        externalId,
        keepActions: [R19_ACTION],
      });
      return done.result;
    });
  }

  // -------------------------------------------------------------------------------------------
  // R09 — itens de repasse
  // -------------------------------------------------------------------------------------------

  /**
   * O que continua com uma conta DESLIGADA (`inativo`/`removido`), lido ao vivo das colunas de
   * responsabilidade (`handover-items.ts`), com o motivo gravado por R06 (`iam_handover_parked`;
   * sem linha, `no_target`). Conta ativa ou com convite pendente não tem item parado: lista vazia.
   * Só identificadores e tipo, nenhum conteúdo de negócio. Cursor assinado, preso ao tenant e à conta.
   */
  private async r09(req: AuthenticatedMachineRequest): Promise<Record<string, unknown>> {
    const organizationId = req.tenantId;
    for (const name of new Set(req.query.keys())) {
      if ((name !== "limit" && name !== "cursor") || req.query.getAll(name).length !== 1) {
        throw new MachineRequestError("VALIDATION_FAILED");
      }
    }
    const rawLimit = req.query.get("limit");
    if (rawLimit !== null && !/^\d{1,3}$/.test(rawLimit)) {
      throw new MachineRequestError("VALIDATION_FAILED");
    }
    const limit = rawLimit === null ? R09_DEFAULT_LIMIT : Number(rawLimit);
    if (limit < 1 || limit > R09_MAX_LIMIT) throw new MachineRequestError("VALIDATION_FAILED");
    const localUserId = req.pathParams["local_user_id"];
    if (!isUuid(localUserId)) throw new MachineRequestError("LOCAL_USER_NOT_FOUND");
    const rawCursor = req.query.get("cursor");
    const after =
      rawCursor === null ? null : this.readHandoverCursor(organizationId, localUserId, rawCursor);

    const page = await withTenant(
      this.db,
      { organizationId, actorService: "cmiam" },
      async (trx) => {
        const user = await trx
          .selectFrom("users")
          .select(["id", "status"])
          .where("id", "=", localUserId)
          .where("organization_id", "=", organizationId)
          .executeTakeFirst();
        if (!user) throw new MachineRequestError("LOCAL_USER_NOT_FOUND");
        if (user.status !== "inativo" && user.status !== "removido") {
          return { items: [], hasMore: false, reasons: new Map<string, string>() };
        }
        const listed = await listHandoverItems(trx, user.id, limit, after);
        return { ...listed, reasons: await parkedReasons(trx, organizationId, user.id) };
      },
    );
    const last = page.items[page.items.length - 1];
    return {
      local_user_id: localUserId,
      next_cursor:
        page.hasMore && last
          ? this.signHandoverCursor(organizationId, localUserId, {
              t: last.itemType,
              a: last.itemId,
            })
          : null,
      items: page.items.map((item) => ({
        item_type: item.itemType,
        item_id: item.itemId,
        parked_reason: page.reasons.get(item.itemType) ?? "no_target",
      })),
    };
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

          // Antes da virada, R17 atrasada não recria o material de quem está recusado.
          if (
            (await emPreparacao(trx, organizationId)) &&
            (await this.recusaVigente(trx, organizationId, item.localUserId))
          ) {
            return "unchanged";
          }

          const codigosAntigos =
            item.codigos !== null && (await this.codigosSaoAtrasados(trx, organizationId, item));
          let result = await this.gravarMaterial(trx, organizationId, item, pepper);
          const codigosGravados = item.codigos !== null && !codigosAntigos;
          if (item.codigos !== null && codigosGravados) {
            await substituirCodigosDaConta(trx, {
              organizationId,
              localUserId: item.localUserId,
              identityEpoch: item.identityEpoch,
              pepper,
              codigos: item.codigos,
            });
            if (result === "unchanged") result = "updated";
          }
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
                  codes_delivered: codigosGravados ? item.codigos!.length : 0,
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

  /** Recusa do feed P05 ainda aberta, pela mesma regra do login de contingência. */
  private async recusaVigente(
    trx: Trx,
    organizationId: string,
    localUserId: string,
  ): Promise<boolean> {
    const linha = await sql`
      select 1
        from iam_refusal_ledger r
        join iam_account_link l
          on l.organization_id = r.organization_id and l.local_user_id = r.local_user_id
       where r.organization_id = ${organizationId}
         and r.local_user_id = ${localUserId}
         and r.cleared_at is null
         and r.identity_epoch >= coalesce(l.last_known_epoch, 0)
       limit 1
    `.execute(trx);
    return linha.rows.length > 0;
  }

  /**
   * `contingency_codes` com `identity_epoch` MENOR que o guardado (do verificador ou dos códigos da
   * conta) chega atrasado e é ignorado, como o verificador (doc 03, R17).
   */
  private async codigosSaoAtrasados(
    trx: Trx,
    organizationId: string,
    item: R17Item,
  ): Promise<boolean> {
    const credencial = await trx
      .selectFrom("iam_contingency_credential")
      .select("identity_epoch")
      .where("organization_id", "=", organizationId)
      .where("local_user_id", "=", item.localUserId)
      .executeTakeFirst();
    const codigos = await trx
      .selectFrom("iam_contingency_code")
      .select(sql<string | null>`max(identity_epoch)`.as("epoca"))
      .where("organization_id", "=", organizationId)
      .where("local_user_id", "=", item.localUserId)
      .executeTakeFirst();
    const guardada = [credencial?.identity_epoch, codigos?.epoca]
      .filter((e): e is string => e !== null && e !== undefined)
      .map((e) => BigInt(e))
      .reduce((a, b) => (a > b ? a : b), 0n);
    return BigInt(item.identityEpoch) < guardada;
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
