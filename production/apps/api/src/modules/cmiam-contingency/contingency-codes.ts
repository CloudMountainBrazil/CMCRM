import {
  codeH,
  constantTimeEqual,
  isContingencyCodeId,
  normalizeContingencyCode,
  storedVerifierValue,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely, Transaction } from "kysely";
import type { LinkState } from "@cmiam/product-sdk";
import { gravarEventoDeContingencia } from "./contingency-events.js";
import type { ContingencyPeppers } from "./contingency-peppers.js";

/** O pepper com esse id, ou `null` (arquivo ilegível ou id que este servidor não tem): o código não confere. */
export function pepperOuNull(
  peppers: Pick<ContingencyPeppers, "byId">,
  id: string,
): Uint8Array | null {
  try {
    return peppers.byId(id);
  } catch {
    return null;
  }
}

/** Código de 16 caracteres que nunca é aceito: só dá ao formato inválido o custo de um código errado. */
const CODIGO_FALSO = "0000000000000000";

/** Um item de `contingency_codes` de R17, já validado: `h` é descartado depois do HMAC. */
export interface CodigoDeR17 {
  codeId: string;
  h: Uint8Array;
}

/**
 * `contingency_codes` de um item R17 (doc 02 §7): lista de `{code_id, h}`, `code_id` UUID v4 em
 * minúsculas e `h` com 32 bytes em base64url SEM preenchimento. `null` = esquema inválido (quem
 * chama recusa o lote com `VALIDATION_FAILED`). Teto de 50 itens e `code_id` único dentro do item.
 */
export function lerCodigosDeR17(bruto: unknown): CodigoDeR17[] | null {
  if (!Array.isArray(bruto) || bruto.length > 50) return null;
  const vistos = new Set<string>();
  const codigos: CodigoDeR17[] = [];
  for (const item of bruto) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const campos = Object.keys(item);
    if (campos.length !== 2 || !campos.includes("code_id") || !campos.includes("h")) return null;
    const { code_id: codeId, h } = item as { code_id: unknown; h: unknown };
    if (!isContingencyCodeId(codeId) || vistos.has(codeId)) return null;
    if (typeof h !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(h)) return null;
    const bytes = Buffer.from(h, "base64url");
    if (bytes.byteLength !== 32 || bytes.toString("base64url") !== h) return null;
    vistos.add(codeId);
    codigos.push({ codeId, h: new Uint8Array(bytes) });
  }
  return codigos;
}

/**
 * Troca TODOS os códigos da conta pelos que R17 trouxe (regenerar sobe o `identity_epoch` e invalida
 * os anteriores, doc 02 §8). Grava `HMAC-SHA-256(pepper, h)` e zera o `h`. Lista vazia limpa a conta.
 * Roda na transação do item de R17.
 */
export async function substituirCodigosDaConta(
  trx: Transaction<Database>,
  p: {
    organizationId: string;
    localUserId: string;
    identityEpoch: number;
    pepper: { id: string; bytes: Uint8Array };
    codigos: readonly CodigoDeR17[];
  },
): Promise<void> {
  await trx
    .deleteFrom("iam_contingency_code")
    .where("organization_id", "=", p.organizationId)
    .where("local_user_id", "=", p.localUserId)
    .execute();
  for (const codigo of p.codigos) {
    const mac = Buffer.from(storedVerifierValue(p.pepper.bytes, codigo.h));
    codigo.h.fill(0);
    await trx
      .insertInto("iam_contingency_code")
      .values({
        organization_id: p.organizationId,
        code_id: codigo.codeId,
        local_user_id: p.localUserId,
        code_mac: mac,
        pepper_id: p.pepper.id,
        identity_epoch: p.identityEpoch.toString(),
      })
      .execute();
  }
}

/** Quantos códigos ainda não usados a conta tem (o aviso de "poucos restantes" é do CMIaM). */
export async function contarCodigosLivres(
  db: Kysely<Database>,
  organizationId: string,
  localUserId: string,
): Promise<number> {
  const linhas = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("iam_contingency_code")
      .select("code_id")
      .where("local_user_id", "=", localUserId)
      .where("used_at", "is", null)
      .execute(),
  );
  return linhas.length;
}

/**
 * Consumo de um código de contingência CRM-... (doc 02 §8; regra 1 do plano F4).
 *
 *  1. `normalizeContingencyCode(codigo, "cmcrm")` do SDK: espaços e hífens fora, maiúsculas, prefixo
 *     `CRM` conferido e retirado, I/L→1 e O→0, 16 caracteres Crockford. Qualquer falha — inclusive
 *     `PCP-...` — devolve `null`, o MESMO resultado de um código errado (C-20).
 *  2. O `h` depende do `code_id`, que o digitador não conhece: calcula o MAC de cada código livre da
 *     conta (no máximo 20) e compara em tempo constante.
 *  3. O consumo é UM `UPDATE ... WHERE code_id = $1 AND used_at IS NULL RETURNING code_id`; em chamadas
 *     simultâneas só uma devolve linha (C-19). Na MESMA transação grava o `iam_contingency_event`
 *     (`contingency_code_used`, `contingency_event_id` novo, `code_id`, `identity_epoch` do código).
 *
 * Devolve `null` sem dizer qual passo falhou. O código nunca é registrado, auditado nem devolvido.
 */
export async function consumirCodigoDeContingencia(
  db: Kysely<Database>,
  peppers: Pick<ContingencyPeppers, "byId">,
  p: {
    organizationId: string;
    localUserId: string;
    externalId: string;
    codigo: unknown;
    estado: LinkState;
    /** Só gasta o custo (leitura e MACs), sem consumir nada: a cobertura da senha errada (F7, M2). */
    semConsumir?: boolean;
  },
): Promise<{ codeId: string; eventId: string } | null> {
  const normalizado = normalizeContingencyCode(p.codigo, "cmcrm");
  // Formato inválido (inclusive `PCP-...`) percorre o MESMO caminho de um código errado — mesma leitura,
  // mesmos MACs — e só no fim é recusado: o relógio não separa "prefixo errado" de "código errado" (F7, §5.7).
  const valido = normalizado !== null && !p.semConsumir;
  const procurado = normalizado ?? CODIGO_FALSO;
  return withTenant(
    db,
    { organizationId: p.organizationId, actorService: "cmiam-contingency" },
    async (trx) => {
      const livres = await trx
        .selectFrom("iam_contingency_code")
        .select(["code_id", "code_mac", "pepper_id"])
        .where("local_user_id", "=", p.localUserId)
        .where("used_at", "is", null)
        .execute();
      let alvo: string | null = null;
      for (const livre of livres) {
        const pepper = pepperOuNull(peppers, livre.pepper_id);
        if (!pepper) continue;
        const h = codeH({
          product: "cmcrm",
          externalId: p.externalId,
          codeId: livre.code_id,
          normalizedCode: procurado,
        });
        const mac = storedVerifierValue(pepper, h);
        if (constantTimeEqual(mac, new Uint8Array(livre.code_mac))) alvo = livre.code_id;
      }
      if (!alvo || !valido) return null;
      // Dedupe por `code_id`: o UPDATE só devolve linha para quem ainda o encontra livre.
      const gasto = await trx
        .updateTable("iam_contingency_code")
        .set({ used_at: new Date().toISOString() })
        .where("organization_id", "=", p.organizationId)
        .where("local_user_id", "=", p.localUserId)
        .where("code_id", "=", alvo)
        .where("used_at", "is", null)
        .returning(["code_id", "identity_epoch"])
        .executeTakeFirst();
      if (!gasto) return null;
      const eventId = await gravarEventoDeContingencia(trx, {
        organizationId: p.organizationId,
        localUserId: p.localUserId,
        kind: "contingency_code_used",
        identityEpoch: gasto.identity_epoch,
        codeId: gasto.code_id,
        estado: p.estado,
      });
      return { codeId: gasto.code_id, eventId };
    },
  );
}
