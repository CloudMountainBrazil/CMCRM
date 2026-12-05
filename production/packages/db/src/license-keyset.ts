import type { Kysely } from "kysely";
import { sql } from "kysely";
import type { Database } from "./types.js";

/**
 * D18 — persistência do keyset de licença aplicado (colunas da migration 0143 em
 * `platform_installation_status`, linha única). Só guarda e devolve: QUEM decide se um keyset pode
 * ser aplicado (raiz, downgrade, relógio) é `avaliarKeyset`, em `cmsaas-client.ts`; este arquivo
 * só impõe, no próprio SQL, que a versão guardada nunca recua (mesmo com dois processos).
 */
const SINGLETON = "singleton";

export interface KeysetGuardado {
  keyset: unknown;
  signatureB64: string | null;
  version: number;
}

export async function lerKeysetGuardado(db: Kysely<Database>): Promise<KeysetGuardado | null> {
  const r = await db
    .selectFrom("platform_installation_status")
    .select(["license_keyset", "license_keyset_signature", "license_keyset_version"])
    .where("id", "=", SINGLETON)
    .executeTakeFirst();
  if (!r || r.license_keyset === null || r.license_keyset === undefined) return null;
  return {
    keyset: r.license_keyset,
    signatureB64: r.license_keyset_signature,
    version: r.license_keyset_version,
  };
}

/**
 * Grava o keyset aplicado. Devolve false quando a versão guardada já é ≥ (nunca recua) — exceto
 * `substituirInvalido`: o guardado NÃO verifica mais contra as raízes deste build (build novo com
 * raízes novas), então ele não vale nada e o recém-verificado o substitui, qualquer que seja a versão.
 */
export async function gravarKeysetGuardado(
  db: Kysely<Database>,
  entrada: {
    keyset: unknown;
    signatureB64: string;
    version: number;
    agora?: Date;
    substituirInvalido?: boolean;
  },
): Promise<boolean> {
  const quando = (entrada.agora ?? new Date()).toISOString();
  const json = JSON.stringify(entrada.keyset);
  // A linha única pode ainda não existir (1º heartbeat): cria só com as colunas do keyset.
  await sql`
    insert into platform_installation_status (id, license_keyset, license_keyset_signature, license_keyset_version, license_keyset_applied_at)
    values (${SINGLETON}, ${json}::jsonb, ${entrada.signatureB64}, ${entrada.version}, ${quando}::timestamptz)
    on conflict (id) do update
      set license_keyset = excluded.license_keyset,
          license_keyset_signature = excluded.license_keyset_signature,
          license_keyset_version = excluded.license_keyset_version,
          license_keyset_applied_at = excluded.license_keyset_applied_at
      where platform_installation_status.license_keyset_version < excluded.license_keyset_version or ${entrada.substituirInvalido === true}
  `.execute(db);
  const r = await db
    .selectFrom("platform_installation_status")
    .select("license_keyset_version")
    .where("id", "=", SINGLETON)
    .executeTakeFirst();
  return r?.license_keyset_version === entrada.version;
}
