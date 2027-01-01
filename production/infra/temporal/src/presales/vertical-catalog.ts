import type { Kysely } from "kysely";
import { redactText } from "integrations-security";
import { presalesBaseUrl, resolvePairKey, withTenant, type Database } from "db";
import {
  enviarCatalogoDeVerticais,
  PortaIndisponivelError,
  type RespostaDaPorta,
  type RespostaDoCatalogo,
} from "./port-client.js";

/**
 * 0174 — a entrega da lista de verticais ao CMPCP (contrato em `docs/04-INTEGRACOES.md`): sempre a
 * lista inteira da organização com o número de versão; repetição e ordem trocada não têm efeito do
 * outro lado. CMPCP antigo (404/405) não é erro: fica marcado "sem suporte" e se tenta de novo na
 * próxima conferência.
 */
export type DesfechoDoCatalogo =
  "sem_par" | "sem_lista" | "sincronizado" | "sem_suporte" | "recusado";

/** A VERSÃO é lida antes dos itens: uma mudança no meio só pode gerar um envio a mais. */
async function montar(db: Kysely<Database>, organizationId: string) {
  return withTenant(db, { organizationId }, async (trx) => {
    const estado = await trx
      .selectFrom("vertical_catalog_state")
      .select("version")
      .executeTakeFirst();
    const versao = Number(estado?.version ?? 0);
    if (versao === 0) return null;
    const verticais = await trx
      .selectFrom("verticals")
      .select(["id", "name", "is_active", "sort_order"])
      .orderBy("sort_order")
      .orderBy("name")
      .execute();
    const subs = await trx
      .selectFrom("subverticals")
      .select(["id", "vertical_id", "name", "is_active", "sort_order"])
      .orderBy("sort_order")
      .orderBy("name")
      .execute();
    const item = (i: { id: string; name: string; is_active: boolean; sort_order: string }) => ({
      id: i.id,
      name: i.name,
      active: i.is_active,
      sort_order: Number(i.sort_order),
    });
    return {
      crm_organization_id: organizationId,
      catalog_version: versao,
      generated_at: new Date().toISOString(),
      verticals: verticais.map((v) => ({
        ...item(v),
        subverticals: subs.filter((s) => s.vertical_id === v.id).map(item),
      })),
    };
  });
}

/** Só grava quando algo muda: a conferência de 30 em 30 minutos não pode encher a trilha. */
async function registrar(
  db: Kysely<Database>,
  organizationId: string,
  novo: { synced_version?: number; peer_supports: boolean; last_error: string | null },
): Promise<void> {
  await withTenant(db, { organizationId }, async (trx) => {
    const atual = await trx
      .selectFrom("vertical_catalog_state")
      .select(["synced_version", "peer_supports", "last_error"])
      .executeTakeFirstOrThrow();
    const versao =
      novo.synced_version ?? (atual.synced_version === null ? null : Number(atual.synced_version));
    if (
      String(atual.synced_version) === String(versao) &&
      atual.peer_supports === novo.peer_supports &&
      atual.last_error === novo.last_error
    ) {
      return;
    }
    await trx
      .updateTable("vertical_catalog_state")
      .set({
        synced_version: versao,
        peer_supports: novo.peer_supports,
        last_error: novo.last_error,
        synced_at: new Date().toISOString(),
      })
      .where("organization_id", "=", organizationId)
      .execute();
  });
}

async function registrarErro(db: Kysely<Database>, organizationId: string, erro: string) {
  const anterior = await withTenant(db, { organizationId }, (trx) =>
    trx.selectFrom("vertical_catalog_state").select("peer_supports").executeTakeFirstOrThrow(),
  );
  await registrar(db, organizationId, {
    peer_supports: anterior.peer_supports,
    last_error: erro,
  });
}

/** O CMPCP tem versão maior (banco daqui voltou no tempo): passa à frente dela. */
async function alcancar(
  db: Kysely<Database>,
  organizationId: string,
  doOutroLado: number,
): Promise<boolean> {
  const r = await withTenant(db, { organizationId }, async (trx) =>
    trx
      .updateTable("vertical_catalog_state")
      .set({ version: doOutroLado + 1 })
      .where("organization_id", "=", organizationId)
      .where("version", "<", String(doOutroLado))
      .executeTakeFirst(),
  );
  return Number(r.numUpdatedRows) > 0;
}

export async function sincronizarCatalogoDeVerticais(
  db: Kysely<Database>,
  organizationId: string,
): Promise<DesfechoDoCatalogo> {
  const pairKey = await resolvePairKey(db);
  if (!pairKey || !presalesBaseUrl()) return "sem_par";

  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const corpo = await montar(db, organizationId);
    if (!corpo) return "sem_lista";
    // Falha temporária lança: a retentativa é do Temporal, e o heartbeat reenvia a lista.
    let r: RespostaDaPorta<RespostaDoCatalogo>;
    try {
      r = await enviarCatalogoDeVerticais(pairKey, corpo);
    } catch (erro) {
      if (erro instanceof PortaIndisponivelError && erro.status) {
        await registrarErro(db, organizationId, redactText(`vertical-catalog: ${erro.message}`));
      }
      throw erro;
    }
    if (r.status === 200) {
      await registrar(db, organizationId, {
        synced_version: corpo.catalog_version,
        peer_supports: true,
        last_error: null,
      });
      return "sincronizado";
    }
    if (r.status === 404 || r.status === 405) {
      await registrar(db, organizationId, { peer_supports: false, last_error: null });
      return "sem_suporte";
    }
    const atual = r.corpo?.current_version;
    if (r.status === 409 && typeof atual === "number") {
      // Envio antigo que chegou depois de um novo: não há o que fazer, o novo já está lá.
      if (!(await alcancar(db, organizationId, atual))) return "sincronizado";
      continue;
    }
    const erro = redactText(`vertical-catalog respondeu ${r.status}: ${r.corpo?.error ?? r.bruto}`);
    await registrarErro(db, organizationId, erro);
    return "recusado";
  }
  return "recusado";
}
