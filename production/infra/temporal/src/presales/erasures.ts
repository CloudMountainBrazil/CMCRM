import { resolvePairKey, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import { enviarEsquecimento, PortaIndisponivelError, verificarPar } from "./port-client.js";

/**
 * R10, seção 13: a saída do aviso de esquecimento. Vai só identificador e instante. Sem recibo
 * válido (queda, qualquer recusa, par sem endereço, CMPCP antigo) a linha continua pendente, com o
 * motivo à vista, e a exceção faz o Temporal tentar de novo. Nunca vira falha definitiva.
 */
export interface AvisoInput {
  organizationId: string;
  userId: string;
}

/** O CMPCP respondeu e recusou ESTE aviso: os demais podem sair. */
class AvisoRecusadoError extends PortaIndisponivelError {}

async function enviar(pairKey: string, userId: string, erasedAt: string): Promise<string | null> {
  const par = await verificarPar(pairKey);
  if (par.status !== 200) return `O CMPCP respondeu ${par.status}.`;
  if (par.corpo?.erasure_notice_version !== 1) return "O CMPCP ligado ainda não recebe este aviso.";
  const r = await enviarEsquecimento(pairKey, `erasure:${userId}`, {
    schema_version: 1,
    user_id: userId,
    erased_at: erasedAt,
  });
  const valido =
    (r.status === 200 || r.status === 201) &&
    r.corpo?.user_id === userId &&
    typeof r.corpo.receipt_id === "string" &&
    r.corpo.receipt_id !== "";
  if (valido) return null;
  const motivo = `O CMPCP respondeu ${r.status} sem recibo válido.`;
  throw new AvisoRecusadoError(motivo);
}

export async function entregarAvisoDeEsquecimento(
  db: Kysely<Database>,
  input: AvisoInput,
): Promise<"entregue" | "nada"> {
  const tenant = { organizationId: input.organizationId };
  const aviso = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("pair_erasure_notices")
      .select(["id", "erased_at as erasedAt"])
      .where("origin", "=", "cmcrm")
      .where("user_id", "=", input.userId)
      .where("delivered_at", "is", null)
      .executeTakeFirst(),
  );
  if (!aviso) return "nada";

  let motivo: string | null;
  let recusado = false;
  try {
    const pairKey = await resolvePairKey(db);
    motivo = pairKey
      ? await enviar(pairKey, input.userId, new Date(aviso.erasedAt).toISOString())
      : "Sem ligação ativa com o CMPCP.";
  } catch (erro) {
    if (!(erro instanceof PortaIndisponivelError)) throw erro;
    recusado = erro instanceof AvisoRecusadoError;
    motivo = recusado
      ? erro.message
      : erro.status
        ? `O CMPCP respondeu ${erro.status} sem recibo válido.`
        : "O CMPCP está fora do ar ou sem endereço configurado.";
  }
  await withTenant(db, tenant, (trx) =>
    trx
      .updateTable("pair_erasure_notices")
      .set(
        motivo
          ? { delivery_error: motivo }
          : { delivery_error: null, delivered_at: new Date().toISOString() },
      )
      .where("id", "=", aviso.id)
      .where("delivered_at", "is", null)
      .execute(),
  );
  if (motivo) throw new (recusado ? AvisoRecusadoError : PortaIndisponivelError)(motivo);
  return "entregue";
}

/** A cada heartbeat: o que ficou sem workflow (reaplicação, Temporal fora) sai por aqui. */
export async function reenviarAvisosPendentes(db: Kysely<Database>): Promise<number> {
  const organizacoes = await organizacoesAgendadas(db);
  let entregues = 0;
  for (const { id: organizationId } of organizacoes) {
    const pendentes = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("pair_erasure_notices")
        .select("user_id as userId")
        .where("origin", "=", "cmcrm")
        .where("delivered_at", "is", null)
        .orderBy("created_at", "asc")
        .limit(50)
        .execute(),
    );
    for (const { userId } of pendentes) {
      try {
        if ((await entregarAvisoDeEsquecimento(db, { organizationId, userId })) === "entregue") {
          entregues++;
        }
      } catch (erro) {
        if (erro instanceof AvisoRecusadoError) continue;
        if (!(erro instanceof PortaIndisponivelError)) throw erro;
        return entregues;
      }
    }
  }
  return entregues;
}
