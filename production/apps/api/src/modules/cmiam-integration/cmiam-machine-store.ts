import type { IdempotencyStore, MachineKey, StoredOutcome } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { sql } from "kysely";

/**
 * F3 do CMIaM — a persistência dos passos 2, 10 e 15 do doc 03 §3, sobre as tabelas da migration
 * 0123: `iam_machine_key` (por `kid`), `iam_machine_jti` (anti-replay) e `iam_applied_operation`
 * (idempotência, lease e fencing). O VERIFICADOR em si é do `@cmiam/product-sdk`; aqui só mora o
 * que o SDK declara como gancho do produto.
 *
 * Tudo abre `withTenant` na organização que o chamador já resolveu. O `organization_id` do
 * payload NÃO é confiável antes da assinatura: ele só escolhe onde procurar o `kid` (a policy de
 * `iam_machine_key` é por `current_org_id()`), e o SDK depois exige que a chave encontrada
 * pertença ao mesmo escopo que o token afirma e que a assinatura feche.
 */

const SWEEP_EVERY_MS = 10 * 60_000;
const lastSweep = new Map<string, number>();

/** `true` no máximo uma vez a cada 10 min por (tabela, organização), neste processo. */
function dueForSweep(table: string, organizationId: string): boolean {
  const key = `${table}:${organizationId}`;
  const now = Date.now();
  if (now - (lastSweep.get(key) ?? 0) < SWEEP_EVERY_MS) return false;
  lastSweep.set(key, now);
  return true;
}

const KEY_CLASSES = new Set(["read", "write", "admin", "contingency"]);

/**
 * Passo 2: `iam_machine_key` por `kid`, só na organização indicada. Chave revogada, de classe
 * desconhecida ou sem emissor registrado (`iam_integration.issuer` nulo) não existe para o SDK
 * — o resultado é o mesmo `TOKEN_INVALID` de um `kid` qualquer.
 */
export async function findMachineKey(
  db: Kysely<Database>,
  organizationId: string,
  kid: string,
): Promise<MachineKey | undefined> {
  const row = await withTenant(db, { organizationId, actorService: "cmiam" }, (trx) =>
    trx
      .selectFrom("iam_machine_key as k")
      .leftJoin("iam_integration as i", "i.organization_id", "k.organization_id")
      .select([
        "k.kid",
        "k.key_class",
        "k.public_key",
        "k.not_before",
        "k.not_after",
        "k.revoked_at",
        "i.issuer",
      ])
      .where("k.organization_id", "=", organizationId)
      .where("k.kid", "=", kid)
      .executeTakeFirst(),
  );
  if (!row || row.revoked_at !== null || !row.issuer || !KEY_CLASSES.has(row.key_class)) {
    return undefined;
  }
  return {
    kid: row.kid,
    jwk: { kty: "OKP", crv: "Ed25519", x: row.public_key },
    keyClass: row.key_class as MachineKey["keyClass"],
    tenantId: organizationId,
    iss: row.issuer,
    notBefore: Math.floor(new Date(row.not_before).getTime() / 1000),
    notAfter: Math.floor(new Date(row.not_after).getTime() / 1000),
  };
}

/**
 * Organização dona do `kid` segundo `cmiam_machine_key_owner` (migration 0127, `SECURITY DEFINER`:
 * a RLS de `iam_machine_key` esconde as outras organizações). Devolve só o `organization_id`, e só
 * quando há UMA dona: `kid` inexistente, revogado ou repetido entre organizações → `undefined`
 * (a API não escolhe dono ao acaso). Quem chama lê a chave por `findMachineKey`, pela RLS.
 */
export async function findMachineKeyOwner(
  db: Kysely<Database>,
  kid: string,
): Promise<string | undefined> {
  const { rows } = await sql<{ organization_id: string; key_class: string }>`
    select organization_id, key_class from cmiam_machine_key_owner(${kid})
  `.execute(db);
  const [only] = rows;
  return rows.length === 1 && only && KEY_CLASSES.has(only.key_class)
    ? only.organization_id
    : undefined;
}

/**
 * Passo 10: grava o `jti` numa transação PRÓPRIA, já confirmada quando a função retorna — um
 * rollback da operação de negócio, que vem depois, não o libera. `false` = já existia (replay).
 * Retém até `retainUntilSec` (`exp` + 90 s); as linhas vencidas saem por varredura oportunista.
 */
export async function recordMachineJti(
  db: Kysely<Database>,
  organizationId: string,
  jti: string,
  retainUntilSec: number,
): Promise<boolean> {
  const inserted = await withTenant(db, { organizationId, actorService: "cmiam" }, async (trx) => {
    if (dueForSweep("iam_machine_jti", organizationId)) {
      await trx
        .deleteFrom("iam_machine_jti")
        .where("expires_at", "<", sql<Date>`now()`)
        .execute();
    }
    return trx
      .insertInto("iam_machine_jti")
      .values({
        organization_id: organizationId,
        jti,
        expires_at: new Date(retainUntilSec * 1000).toISOString(),
      })
      .onConflict((oc) => oc.columns(["organization_id", "jti"]).doNothing())
      .returning("jti")
      .executeTakeFirst();
  });
  return inserted !== undefined;
}

const RETENTION_DAYS = 90;

type BeginResult = Awaited<ReturnType<IdempotencyStore["begin"]>>;

function fingerprintText(fingerprint: Uint8Array): string {
  return Buffer.from(fingerprint).toString("base64url");
}

/**
 * Passo 15 / doc 03 §5, em `iam_applied_operation`. Atômico por `(organização, chave)`:
 *
 * - chave nova → insere `in_progress` com lease e `fencing_token = 1`;
 * - chave existente → lê `FOR UPDATE`: impressão diferente = `reused`; concluída/recusada =
 *   `done`; em andamento com lease válida = `in_progress`; lease vencida = RETOMADA com
 *   `fencing_token + 1`, e a execução antiga perde o direito de gravar (`complete` e
 *   `assertFence` conferem o token).
 *
 * O registro guarda só identificadores e códigos em `item_result`, nunca nome nem e-mail.
 */
export class PgIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly organizationId: string,
  ) {}

  async begin(key: string, fingerprint: Uint8Array, leaseMs: number): Promise<BeginResult> {
    const sha = fingerprintText(fingerprint);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const outcome = await withTenant(
        this.db,
        { organizationId: this.organizationId, actorService: "cmiam" },
        async (trx) => {
          if (dueForSweep("iam_applied_operation", this.organizationId)) {
            await trx
              .deleteFrom("iam_applied_operation")
              .where("created_at", "<", sql<Date>`now() - ${RETENTION_DAYS} * interval '1 day'`)
              .execute();
          }
          const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
          const inserted = await trx
            .insertInto("iam_applied_operation")
            .values({
              organization_id: this.organizationId,
              idempotency_key: key,
              request_sha256: sha,
              status: "in_progress",
              lease_expires_at: leaseUntil,
              fencing_token: 1,
            })
            .onConflict((oc) => oc.columns(["organization_id", "idempotency_key"]).doNothing())
            .returning("fencing_token")
            .executeTakeFirst();
          if (inserted)
            return { kind: "acquired" as const, fencingToken: String(inserted.fencing_token) };

          const row = await trx
            .selectFrom("iam_applied_operation")
            .selectAll()
            .where("organization_id", "=", this.organizationId)
            .where("idempotency_key", "=", key)
            .forUpdate()
            .executeTakeFirst();
          // Liberada (`release`) entre o conflito e a leitura: tenta de novo, agora como chave nova.
          if (!row) return undefined;
          if (row.request_sha256 !== sha) return { kind: "reused" as const };
          if (row.status === "completed" || row.status === "rejected") {
            return { kind: "done" as const, outcome: row.item_result as StoredOutcome };
          }
          const leaseLeftMs = new Date(row.lease_expires_at).getTime() - Date.now();
          if (leaseLeftMs > 0) {
            return {
              kind: "in_progress" as const,
              retryAfterSec: Math.max(1, Math.ceil(leaseLeftMs / 1000)),
            };
          }
          const taken = await trx
            .updateTable("iam_applied_operation")
            .set({
              fencing_token: sql<string>`fencing_token + 1`,
              lease_expires_at: leaseUntil,
            })
            .where("organization_id", "=", this.organizationId)
            .where("idempotency_key", "=", key)
            .returning("fencing_token")
            .executeTakeFirstOrThrow();
          return { kind: "acquired" as const, fencingToken: String(taken.fencing_token) };
        },
      );
      if (outcome) return outcome;
    }
    return { kind: "in_progress", retryAfterSec: 1 };
  }

  async complete(key: string, fencingToken: string, outcome: StoredOutcome): Promise<boolean> {
    const done = await withTenant(
      this.db,
      { organizationId: this.organizationId, actorService: "cmiam" },
      (trx) =>
        trx
          .updateTable("iam_applied_operation")
          .set({
            status: outcome.kind === "result" ? "completed" : "rejected",
            item_result: JSON.stringify(outcome),
            applied_at: new Date().toISOString(),
          })
          .where("organization_id", "=", this.organizationId)
          .where("idempotency_key", "=", key)
          .where("fencing_token", "=", fencingToken)
          .where("status", "=", "in_progress")
          .returning("idempotency_key")
          .executeTakeFirst(),
    );
    return done !== undefined;
  }

  async release(key: string, fencingToken: string): Promise<void> {
    await withTenant(
      this.db,
      { organizationId: this.organizationId, actorService: "cmiam" },
      (trx) =>
        trx
          .deleteFrom("iam_applied_operation")
          .where("organization_id", "=", this.organizationId)
          .where("idempotency_key", "=", key)
          .where("fencing_token", "=", fencingToken)
          .where("status", "=", "in_progress")
          .execute(),
    );
  }
}
