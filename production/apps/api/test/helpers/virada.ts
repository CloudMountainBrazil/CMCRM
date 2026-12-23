import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "db";
import type { Kysely } from "kysely";
import {
  addKey,
  relatorioDaVirada,
  setMode,
} from "../../src/modules/cmiam-integration/cmiam-integration.commands.js";
import { createSyntheticUser, getMigratorDb, type SyntheticOrg } from "./test-db.js";

/** Pepper sintético (0600) e endereço de sonda: o material de contingência que a virada exige. */
export function ambienteDeContingencia(): NodeJS.ProcessEnv {
  const arquivo = join(mkdtempSync(join(tmpdir(), "virada-")), "pepper");
  writeFileSync(arquivo, randomBytes(32), { mode: 0o600 });
  return {
    CMIAM_CONTINGENCY_PEPPER_FILE: arquivo,
    CMIAM_PROBE_BASE_URL: "https://iam.teste.invalid:8444",
  };
}

/** Conta mestre com vínculo ativo e chave `contingency` válida: o que falta para a virada ligar. */
export async function prepararVirada(
  iamAdmin: Kysely<Database>,
  org: SyntheticOrg,
  operador: string,
): Promise<void> {
  const migrator = getMigratorDb();
  let mestre = await migrator
    .selectFrom("users")
    .select("id")
    .where("organization_id", "=", org.id)
    .where("is_master_email", "=", true)
    .executeTakeFirst();
  if (!mestre) {
    mestre = await createSyntheticUser(org, `mestre-${randomUUID()}@virada.test`, "org_admin");
    await migrator
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", mestre.id)
      .execute();
  }
  await migrator
    .insertInto("iam_account_link")
    .values({
      organization_id: org.id,
      account_link_id: randomUUID(),
      local_user_id: mestre.id,
      external_id: randomUUID(),
      status: "active",
    })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const chave = await migrator
    .selectFrom("iam_machine_key")
    .select("kid")
    .where("organization_id", "=", org.id)
    .where("key_class", "=", "contingency")
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!chave) {
    const jwk = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
    await addKey(
      iamAdmin,
      org.id,
      { keyClass: "contingency", jwk: { ...jwk, kid: `virada-${randomUUID()}` } },
      operador,
    );
  }
}

/** `mode managed` como o operador faz: lê a lista e confirma. A organização já está em `preparing`. */
export async function virar(
  iamAdmin: Kysely<Database>,
  org: SyntheticOrg,
  operador: string,
): Promise<void> {
  await prepararVirada(iamAdmin, org, operador);
  const env = ambienteDeContingencia();
  const { confirmacao } = await relatorioDaVirada(iamAdmin, org.id, operador, env);
  await setMode(iamAdmin, org.id, "managed", operador, { confirmacao, env });
}
