import type { Kysely } from "kysely";
import { decryptSecret, encryptSecret } from "integrations-security";
import type { Database } from "./types.js";

/**
 * CMPEX F7, K1-CRM-C (A4) — a chave do par CMCRM <-> CMPEX, entregue pelo CMSaaS no campo
 * `pair_key_cmpex` da licença assinada (só existe com par CMPEX ativo). O CMCRM chama o CMPEX com o
 * cabeçalho `X-Pair-Key` igual a este valor.
 *
 * Mesma disciplina de `presales-pair.ts`: chamada SÓ depois de a assinatura Ed25519 ter sido
 * verificada; a chave fica cifrada; a ausência do campo é informação e apaga a chave guardada (é
 * assim que a revogação do par chega, sem comando e sem passo manual).
 */
export async function aplicarChaveCmpexDaLicenca(
  db: Kysely<Database>,
  licenca: { pair_key_cmpex?: unknown },
): Promise<{ mudou: boolean; estado: "recebida" | "mantida" | "removida" | "ausente" }> {
  const linha = await db
    .selectFrom("platform_cmpex_pair")
    .selectAll()
    .where("id", "=", "singleton")
    .executeTakeFirst();
  const nova =
    typeof licenca.pair_key_cmpex === "string" && licenca.pair_key_cmpex.trim().length > 0
      ? licenca.pair_key_cmpex.trim()
      : null;
  const agora = new Date().toISOString();

  const gravar = async (valores: Record<string, unknown>) => {
    if (linha) {
      await db
        .updateTable("platform_cmpex_pair")
        .set(valores as never)
        .where("id", "=", "singleton")
        .execute();
    } else {
      await db
        .insertInto("platform_cmpex_pair")
        .values({ id: "singleton", ...valores } as never)
        .execute();
    }
  };

  if (!nova) {
    if (!linha?.pair_key_encrypted) return { mudou: false, estado: "ausente" };
    await gravar({ pair_key_encrypted: null, pair_key_hint: null, key_removed_at: agora });
    return { mudou: true, estado: "removida" };
  }
  const atual = linha?.pair_key_encrypted ? decifrar(linha.pair_key_encrypted) : null;
  if (atual === nova) return { mudou: false, estado: "mantida" };
  await gravar({
    pair_key_encrypted: encryptSecret(nova),
    pair_key_hint: nova.length >= 4 ? nova.slice(-4) : null,
    key_received_at: agora,
    key_removed_at: null,
  });
  return { mudou: true, estado: "recebida" };
}

/** A chave em claro, para quem chama o CMPEX. `null` quando não há par (estado legítimo, não erro). */
export async function resolveCmpexPairKey(db: Kysely<Database>): Promise<string | null> {
  const linha = await db
    .selectFrom("platform_cmpex_pair")
    .select("pair_key_encrypted")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  return linha?.pair_key_encrypted ? decifrar(linha.pair_key_encrypted) : null;
}

function decifrar(cifrada: string): string | null {
  try {
    return decryptSecret(cifrada);
  } catch {
    return null;
  }
}
