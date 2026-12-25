import { withTenant, type Database } from "db";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  CMIAM_CONTRACT_VERSION,
  KEY_CLASSES,
  MODE_TRANSITIONS,
  isIntegrationMode,
  type IntegrationMode,
  type KeyClass,
} from "./integration-mode.js";
import { montarRelatorioDaVirada, type RelatorioDaVirada } from "./cmiam-cutover.js";
import { revogarSessoesLocaisDeContasGeridas } from "./managed-account.js";

/**
 * F3 do CMIaM — a lógica do comando local `cmiam-integration` (`scripts/cmiam-integration.ts` é só
 * o invólucro de linha de comando). Mora em `src/` para os testes de integração exercitarem
 * EXATAMENTE o que o operador roda.
 *
 * ## Por que existe, e o que ela garante
 *
 * O interruptor da integração (`iam_integration.integration_mode`) e as chaves públicas de máquina
 * (`iam_machine_key`) só mudam FORA DE BANDA: por quem tem acesso ao servidor do produto. Nenhuma
 * rota da API grava nesses dois lugares — `cmcrm_app` só os lê; quem escreve é a role
 * `cmcrm_iam_admin` (migration 0123), que é a ÚNICA que este módulo recebe. Uma chave de máquina
 * vazada, portanto, não consegue cadastrar outra nem religar o modo.
 *
 * Toda ação abre `withTenant` na organização e grava uma linha em `audit_log` com
 * `actor_service = 'cmiam-cli'` e o operador do sistema operacional em `changes.os_operator`
 * (doc 03 §3: "sempre com registro na auditoria do produto"). Nada aqui imprime nem guarda chave
 * privada: só a pública (`x` da JWK Ed25519) entra no banco.
 *
 * Fonte das regras: CMIaM `docs/03-api-de-maquina.md` §3 (chaves e classes) e §4 (modos);
 * `docs/04-modelo-de-dados.md` §5 (bootstrap-link) e `docs/01-protocolo-oidc.md` §7.1 (janela de emergência).
 */

export class CmiamCommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CmiamCommandError";
  }
}

const ACTOR_SERVICE = "cmiam-cli";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KID = /^[A-Za-z0-9._:-]{1,128}$/;
const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;
/** Vida padrão da chave de máquina, a mesma que `cmiam-admin client register` usa (365 dias). */
const DEFAULT_KEY_DAYS = 365;
/** No máximo duas chaves válidas por classe durante a rotação (doc 03 §3). */
const MAX_VALID_KEYS_PER_CLASS = 2;
export const EMERGENCY_WINDOW_MAX_MINUTES = 30;

type Trx = Transaction<Database>;

function requireUuid(value: string, name: string): string {
  if (!UUID.test(value)) throw new CmiamCommandError("USAGE", `${name} precisa ser um UUID`);
  return value.toLowerCase();
}

async function inTenant<T>(
  db: Kysely<Database>,
  organizationId: string,
  operator: string,
  fn: (trx: Trx) => Promise<T>,
): Promise<T> {
  requireUuid(organizationId, "organization-id");
  return withTenant(
    db,
    { organizationId, actorService: ACTOR_SERVICE, actorContext: { os_operator: operator } },
    async (trx) => {
      // Uma ação por vez por organização: as regras abaixo (duas chaves por classe, transições)
      // leem e depois escrevem, e duas execuções simultâneas poderiam passar juntas.
      const chaveDaTrava = "iam-integration:" + organizationId;
      await sql`select pg_advisory_xact_lock(hashtextextended(${chaveDaTrava}, 0))`.execute(trx);
      return fn(trx);
    },
  );
}

async function audit(
  trx: Trx,
  organizationId: string,
  operator: string,
  action: string,
  changes: Record<string, unknown>,
): Promise<void> {
  // `entity_id` é uuid NOT NULL e estas tabelas não têm `id` próprio: a entidade é a organização.
  await trx
    .insertInto("audit_log")
    .values({
      organization_id: organizationId,
      action,
      entity_table: "iam_integration",
      entity_id: organizationId,
      changes: JSON.stringify({ ...changes, os_operator: operator }),
      actor_service: ACTOR_SERVICE,
    })
    .execute();
}

async function currentRow(trx: Trx, organizationId: string) {
  return trx
    .selectFrom("iam_integration")
    .selectAll()
    .where("organization_id", "=", organizationId)
    .executeTakeFirst();
}

async function currentMode(trx: Trx, organizationId: string): Promise<IntegrationMode> {
  const row = await currentRow(trx, organizationId);
  if (!row) return "local";
  if (!isIntegrationMode(row.integration_mode)) {
    throw new CmiamCommandError("STATE", `modo inválido no banco: ${String(row.integration_mode)}`);
  }
  return row.integration_mode;
}

/** Revoga as chaves ainda não revogadas das classes dadas (todas, se `classes` for omitido). */
async function revokeKeys(
  trx: Trx,
  organizationId: string,
  classes?: readonly KeyClass[],
): Promise<string[]> {
  let query = trx
    .updateTable("iam_machine_key")
    .set({ revoked_at: new Date().toISOString() })
    .where("organization_id", "=", organizationId)
    .where("revoked_at", "is", null);
  if (classes) query = query.where("key_class", "in", [...classes]);
  const rows = await query.returning("kid").execute();
  return rows.map((r) => r.kid);
}

// --- status ----------------------------------------------------------------------------------

export interface IntegrationStatus {
  organizationId: string;
  mode: IntegrationMode;
  changedAt: Date | null;
  emergencyWindowUntil: Date | null;
  keys: {
    kid: string;
    keyClass: string;
    notBefore: Date;
    notAfter: Date;
    revokedAt: Date | null;
  }[];
  links: { accountLinkId: string; localUserId: string; status: string }[];
}

export async function getStatus(
  db: Kysely<Database>,
  organizationId: string,
  operator: string,
): Promise<IntegrationStatus> {
  return inTenant(db, organizationId, operator, async (trx) => {
    const row = await currentRow(trx, organizationId);
    const keys = await trx
      .selectFrom("iam_machine_key")
      .select(["kid", "key_class", "not_before", "not_after", "revoked_at"])
      .where("organization_id", "=", organizationId)
      .orderBy("created_at")
      .execute();
    const links = await trx
      .selectFrom("iam_account_link")
      .select(["account_link_id", "local_user_id", "status"])
      .where("organization_id", "=", organizationId)
      .execute();
    return {
      organizationId,
      mode: row ? (row.integration_mode as IntegrationMode) : "local",
      changedAt: row?.changed_at ?? null,
      emergencyWindowUntil: row?.emergency_window_until ?? null,
      keys: keys.map((k) => ({
        kid: k.kid,
        keyClass: k.key_class,
        notBefore: k.not_before,
        notAfter: k.not_after,
        revokedAt: k.revoked_at ?? null,
      })),
      links: links.map((l) => ({
        accountLinkId: l.account_link_id,
        localUserId: l.local_user_id,
        status: l.status,
      })),
    };
  });
}

// --- modo ------------------------------------------------------------------------------------

/** O que a virada faria agora, sem mudar nada. */
export async function relatorioDaVirada(
  db: Kysely<Database>,
  organizationId: string,
  operator: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<RelatorioDaVirada> {
  return inTenant(db, organizationId, operator, (trx) =>
    montarRelatorioDaVirada(trx, organizationId, env),
  );
}

export interface SetModeResult {
  from: IntegrationMode;
  to: IntegrationMode;
  revokedKeys: string[];
}

/**
 * Muda o modo. Efeitos sobre as chaves, na MESMA transação (doc 03 §4):
 *  - `managed → frozen`: revoga `write`, `admin` e `contingency`; a `read` fica (abre só R01);
 *  - `preparing → local`: revoga todas;
 *  - `frozen → preparing`: revoga as que sobraram — religar exige chaves novas (e a
 *    `public_key` única no banco impede recadastrar a mesma).
 * Sair de `managed` ou entrar em outro modo apaga a janela de emergência.
 */
export async function setMode(
  db: Kysely<Database>,
  organizationId: string,
  target: string,
  operator: string,
  options: { issuer?: string; confirmacao?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<SetModeResult> {
  if (!isIntegrationMode(target)) {
    throw new CmiamCommandError("USAGE", `modo inválido: ${target}`);
  }
  return inTenant(db, organizationId, operator, async (trx) => {
    const from = await currentMode(trx, organizationId);
    if (from === target) {
      throw new CmiamCommandError("TRANSITION", `a organização já está em '${target}'`);
    }
    if (!MODE_TRANSITIONS[from].includes(target)) {
      throw new CmiamCommandError(
        "TRANSITION",
        `transição não permitida: ${from} → ${target} (permitidas a partir de ${from}: ${MODE_TRANSITIONS[from].join(", ")})`,
      );
    }

    // A virada é conferida DENTRO da transação travada: a lista confirmada é a que vale agora.
    let semAcesso: string[] = [];
    if (target === "managed") {
      const r = await montarRelatorioDaVirada(trx, organizationId, options.env);
      if (r.pendencias.length > 0) {
        throw new CmiamCommandError("CUTOVER", `a virada não liga: ${r.pendencias.join("; ")}`);
      }
      if (options.confirmacao !== r.confirmacao) {
        throw new CmiamCommandError(
          "CUTOVER",
          `falta confirmar quem perde o acesso: --confirmacao="${r.confirmacao}"`,
        );
      }
      semAcesso = r.semAcesso.map((c) => c.id);
    }

    let revokedKeys: string[] = [];
    if (from === "managed" && target === "frozen") {
      revokedKeys = await revokeKeys(trx, organizationId, ["write", "admin", "contingency"]);
    } else if (from === "preparing" && target === "local") {
      revokedKeys = await revokeKeys(trx, organizationId);
    } else if (from === "frozen" && target === "preparing") {
      revokedKeys = await revokeKeys(trx, organizationId);
    }

    const now = new Date().toISOString();
    await trx
      .insertInto("iam_integration")
      .values({
        organization_id: organizationId,
        integration_mode: target,
        frozen_at: target === "frozen" ? now : null,
        emergency_window_until: null,
        issuer: options.issuer ?? null,
        contract_version: CMIAM_CONTRACT_VERSION,
        changed_at: now,
        changed_by_kind: "os_operator",
      })
      .onConflict((oc) =>
        oc.column("organization_id").doUpdateSet({
          integration_mode: target,
          frozen_at: target === "frozen" ? now : null,
          emergency_window_until: null,
          ...(options.issuer ? { issuer: options.issuer } : {}),
          contract_version: CMIAM_CONTRACT_VERSION,
          changed_at: now,
          changed_by_kind: "os_operator",
        }),
      )
      .execute();

    // Ligar `managed`: a sessão local que a conta gerida já tinha não sobrevive ao modo.
    const revokedSessions =
      target === "managed"
        ? (await revogarSessoesLocaisDeContasGeridas(trx, organizationId)).length
        : 0;

    await audit(trx, organizationId, operator, "iam.mode_changed", {
      from,
      to: target,
      revoked_keys: revokedKeys,
      // Só ids: nome e e-mail ficam na tela do operador.
      ...(target === "managed"
        ? { revoked_local_sessions: revokedSessions, accounts_without_access: semAcesso }
        : {}),
    });
    return { from, to: target, revokedKeys };
  });
}

// --- chaves de máquina -----------------------------------------------------------------------

export interface AddKeyInput {
  keyClass: string;
  /** JWK pública Ed25519 como o `cmiam-admin client register` a imprime. Qualquer `d` recusa. */
  jwk: unknown;
  /** Sobrepõe `jwk.kid`. */
  kid?: string;
  notBefore?: Date;
  notAfter?: Date;
  /** Emissor do CMIaM, gravado se a instalação ainda não o tem (a que nasceu integrada). */
  issuer?: string;
}

function parseJwk(jwk: unknown, kidOverride?: string): { kid: string; x: string } {
  if (typeof jwk !== "object" || jwk === null || Array.isArray(jwk)) {
    throw new CmiamCommandError("USAGE", "a JWK precisa ser um objeto JSON");
  }
  const j = jwk as Record<string, unknown>;
  if ("d" in j) {
    throw new CmiamCommandError(
      "USAGE",
      "a JWK traz o campo 'd' (material privado): recusada. Entregue só a chave PÚBLICA",
    );
  }
  if (j.kty !== "OKP" || j.crv !== "Ed25519") {
    throw new CmiamCommandError("USAGE", "a JWK precisa ser kty=OKP, crv=Ed25519");
  }
  if (typeof j.x !== "string" || !BASE64URL_32_BYTES.test(j.x)) {
    throw new CmiamCommandError("USAGE", "JWK com 'x' inválido (32 bytes em base64url)");
  }
  const kid = kidOverride ?? (typeof j.kid === "string" ? j.kid : undefined);
  if (!kid || !KID.test(kid)) {
    throw new CmiamCommandError("USAGE", "kid ausente ou fora de [A-Za-z0-9._:-]{1,128}");
  }
  return { kid, x: j.x };
}

export async function addKey(
  db: Kysely<Database>,
  organizationId: string,
  input: AddKeyInput,
  operator: string,
): Promise<{ kid: string; keyClass: KeyClass; notBefore: Date; notAfter: Date }> {
  if (!(KEY_CLASSES as readonly string[]).includes(input.keyClass)) {
    throw new CmiamCommandError(
      "USAGE",
      `classe inválida: ${input.keyClass} (${KEY_CLASSES.join(", ")})`,
    );
  }
  const keyClass = input.keyClass as KeyClass;
  const { kid, x } = parseJwk(input.jwk, input.kid);
  const notBefore = input.notBefore ?? new Date();
  const notAfter = input.notAfter ?? new Date(notBefore.getTime() + DEFAULT_KEY_DAYS * 86_400_000);
  if (notAfter <= notBefore) {
    throw new CmiamCommandError("USAGE", "not-after precisa ser posterior a not-before");
  }
  if (notAfter <= new Date()) {
    throw new CmiamCommandError("USAGE", "not-after já passou: a chave nasceria vencida");
  }

  return inTenant(db, organizationId, operator, async (trx) => {
    const mode = await currentMode(trx, organizationId);
    // `local`: "sem integração, sem chaves, API de máquina fechada". `frozen`: só volta por `preparing`.
    if (mode !== "preparing" && mode !== "managed") {
      throw new CmiamCommandError(
        "MODE",
        `chaves só se cadastram em 'preparing' ou 'managed' (modo atual: ${mode})`,
      );
    }
    const valid = await trx
      .selectFrom("iam_machine_key")
      .select(({ fn }) => fn.countAll<string>().as("n"))
      .where("organization_id", "=", organizationId)
      .where("key_class", "=", keyClass)
      .where("revoked_at", "is", null)
      .where("not_after", ">", new Date())
      .executeTakeFirstOrThrow();
    if (Number(valid.n) >= MAX_VALID_KEYS_PER_CLASS) {
      throw new CmiamCommandError(
        "KEY_LIMIT",
        `já há ${MAX_VALID_KEYS_PER_CLASS} chaves válidas na classe '${keyClass}': revogue uma antes (rotação)`,
      );
    }

    const row = await currentRow(trx, organizationId);
    // Instalação que nasceu integrada não passa por `mode`: sem emissor, a chave cadastrada não
    // autentica nada (a porta de máquina confere o `iss` contra esta coluna).
    if (row?.first_admin === "open" && !row.issuer && !input.issuer) {
      throw new CmiamCommandError("USAGE", "instalação nova: informe --issuer=<endereço do CMIaM>");
    }
    if (row && !row.issuer && input.issuer) {
      await trx
        .updateTable("iam_integration")
        .set({ issuer: input.issuer })
        .where("organization_id", "=", organizationId)
        .execute();
    }

    try {
      await trx
        .insertInto("iam_machine_key")
        .values({
          organization_id: organizationId,
          kid,
          key_class: keyClass,
          public_key: x,
          not_before: notBefore.toISOString(),
          not_after: notAfter.toISOString(),
          added_by: operator,
        })
        .execute();
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new CmiamCommandError(
          "KEY_CONFLICT",
          "kid já cadastrado nesta organização, ou chave pública já cadastrada (a mesma chave não vale em dois escopos nem volta depois de revogada)",
        );
      }
      throw error;
    }
    await audit(trx, organizationId, operator, "iam.machine_key_added", {
      kid,
      key_class: keyClass,
      not_before: notBefore.toISOString(),
      not_after: notAfter.toISOString(),
      ...(row && !row.issuer && input.issuer ? { issuer: input.issuer } : {}),
    });
    return { kid, keyClass, notBefore, notAfter };
  });
}

export async function revokeKey(
  db: Kysely<Database>,
  organizationId: string,
  kid: string,
  operator: string,
): Promise<{ kid: string; alreadyRevoked: boolean }> {
  return inTenant(db, organizationId, operator, async (trx) => {
    const row = await trx
      .selectFrom("iam_machine_key")
      .select(["kid", "revoked_at"])
      .where("organization_id", "=", organizationId)
      .where("kid", "=", kid)
      .executeTakeFirst();
    if (!row)
      throw new CmiamCommandError("NOT_FOUND", `chave '${kid}' não existe nesta organização`);
    if (row.revoked_at) return { kid, alreadyRevoked: true };
    await trx
      .updateTable("iam_machine_key")
      .set({ revoked_at: new Date().toISOString() })
      .where("organization_id", "=", organizationId)
      .where("kid", "=", kid)
      .execute();
    await audit(trx, organizationId, operator, "iam.machine_key_revoked", { kid });
    return { kid, alreadyRevoked: false };
  });
}

// --- bootstrap-link ----------------------------------------------------------------------------

/**
 * Par receptor do `cmiam-admin bootstrap-link` do CMIaM (D-8): o CMIaM gera o `account_link_id`,
 * imprime-o e grava o vínculo do lado dele; este comando grava a réplica do lado do produto, em
 * `preparing`, para uma conta que JÁ É administradora local ativa. O login nunca cria vínculo.
 * Repetir com os mesmos três valores é `unchanged`; qualquer conflito parcial é recusado.
 */
export async function bootstrapLink(
  db: Kysely<Database>,
  organizationId: string,
  input: { accountLinkId: string; externalId: string; localUserId: string },
  operator: string,
): Promise<{ outcome: "created" | "unchanged" }> {
  const accountLinkId = requireUuid(input.accountLinkId, "account-link-id");
  const externalId = requireUuid(input.externalId, "external-id");
  const localUserId = requireUuid(input.localUserId, "local-user-id");

  return inTenant(db, organizationId, operator, async (trx) => {
    const mode = await currentMode(trx, organizationId);
    if (mode !== "preparing") {
      throw new CmiamCommandError(
        "MODE",
        `bootstrap-link só roda em 'preparing' (modo atual: ${mode})`,
      );
    }
    const user = await trx
      .selectFrom("users")
      .select(["id", "role", "status"])
      .where("id", "=", localUserId)
      .executeTakeFirst();
    if (!user)
      throw new CmiamCommandError("NOT_FOUND", "conta local inexistente nesta organização");
    if (user.role !== "org_admin" || user.status !== "ativo") {
      throw new CmiamCommandError(
        "NOT_ADMIN",
        "o primeiro vínculo é de uma conta que já seja administradora local ativa",
      );
    }

    const clash = await trx
      .selectFrom("iam_account_link")
      .select(["account_link_id", "external_id", "local_user_id"])
      .where("organization_id", "=", organizationId)
      .where((eb) =>
        eb.or([
          eb("account_link_id", "=", accountLinkId),
          eb("external_id", "=", externalId),
          eb("local_user_id", "=", localUserId),
        ]),
      )
      .execute();
    if (clash.length > 0) {
      const same =
        clash.length === 1 &&
        clash[0]!.account_link_id === accountLinkId &&
        clash[0]!.external_id === externalId &&
        clash[0]!.local_user_id === localUserId;
      if (same) return { outcome: "unchanged" as const };
      throw new CmiamCommandError(
        "LINK_CONFLICT",
        "já existe vínculo com este account-link-id, external-id ou local-user-id",
      );
    }

    await trx
      .insertInto("iam_account_link")
      .values({
        organization_id: organizationId,
        account_link_id: accountLinkId,
        local_user_id: localUserId,
        external_id: externalId,
        status: "active",
      })
      .execute();
    await audit(trx, organizationId, operator, "iam.bootstrap_link", {
      account_link_id: accountLinkId,
      external_id: externalId,
      local_user_id: localUserId,
      link_basis: "bootstrap",
    });
    return { outcome: "created" as const };
  });
}

// --- janela de emergência ------------------------------------------------------------------------

/**
 * Abre a janela em que o login LOCAL por senha da conta mestre vale mesmo em `managed` (CMIaM
 * `docs/01` §7.1). Até 30 min, só em `managed` ou, em outro modo, se a conta mestre foi desligada
 * por R06 (a senha dela só entra pela janela), e é o único jeito de abri-la: o script
 * `f4-senha-do-master.ts` sozinho não abre o login. Quem LÊ a janela (o `login()`) é a frente B
 * seguinte; aqui só se grava e se audita. O chamador imprime o ALERTA CRÍTICO.
 */
export async function openEmergencyWindow(
  db: Kysely<Database>,
  organizationId: string,
  minutes: number,
  operator: string,
): Promise<{ until: Date }> {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > EMERGENCY_WINDOW_MAX_MINUTES) {
    throw new CmiamCommandError(
      "USAGE",
      `minutes precisa ser um inteiro de 1 a ${EMERGENCY_WINDOW_MAX_MINUTES}`,
    );
  }
  return inTenant(db, organizationId, operator, async (trx) => {
    const mode = await currentMode(trx, organizationId);
    const mestreDesligado =
      mode !== "managed" &&
      (await trx
        .selectFrom("iam_account_link")
        .select("account_link_id")
        .where("organization_id", "=", organizationId)
        .where("master_offboarded_at", "is not", null)
        .executeTakeFirst()) !== undefined;
    if (mode !== "managed" && !mestreDesligado) {
      throw new CmiamCommandError(
        "MODE",
        `a janela de emergência só existe em 'managed' (modo atual: ${mode})`,
      );
    }
    const until = new Date(Date.now() + minutes * 60_000);
    await trx
      .updateTable("iam_integration")
      .set({ emergency_window_until: until.toISOString() })
      .where("organization_id", "=", organizationId)
      .execute();
    await audit(trx, organizationId, operator, "iam.emergency_window_opened", {
      severity: "critical",
      minutes,
      until: until.toISOString(),
    });
    return { until };
  });
}

export async function closeEmergencyWindow(
  db: Kysely<Database>,
  organizationId: string,
  operator: string,
): Promise<{ wasOpen: boolean }> {
  return inTenant(db, organizationId, operator, async (trx) => {
    const row = await currentRow(trx, organizationId);
    const wasOpen = !!row?.emergency_window_until && row.emergency_window_until > new Date();
    if (!row?.emergency_window_until) return { wasOpen: false };
    await trx
      .updateTable("iam_integration")
      .set({ emergency_window_until: null })
      .where("organization_id", "=", organizationId)
      .execute();
    await audit(trx, organizationId, operator, "iam.emergency_window_closed", {
      was_open: wasOpen,
    });
    return { wasOpen };
  });
}
