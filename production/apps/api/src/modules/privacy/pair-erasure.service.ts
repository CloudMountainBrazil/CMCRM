import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  cifrarTexto,
  lerTexto,
  REMOVED_MARK,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { inserirEvento } from "../audit/audit-event.service.js";

export type DecisaoDoAviso = "swap_name" | "swap_name_remove_text" | "keep";

const NOME_ELIMINADO = "Usuário removido";

/** As mensagens que a pessoa esquecida mandou daquele CMPCP (demanda antiga, sem par, conta). */
function mensagensDoAviso(
  trx: Transaction<Database>,
  aviso: { userId: string; pairId: string | null },
) {
  return trx
    .selectFrom("opportunity_messages as m")
    .leftJoin("presales_demands as d", "d.id", "m.demand_id")
    .where("m.sender_side", "=", "presales")
    .where("m.remote_author_id", "=", aviso.userId)
    .where(sql<boolean>`(d.pair_id is null or d.pair_id = ${aviso.pairId})`);
}

/**
 * R10, seção 13 — o que quem cuida de privacidade vê e decide. Uma decisão por pedido, auditada na
 * mesma transação. Decidir nunca gera aviso de volta e a trilha não é reescrita.
 */
@Injectable()
export class PairErasureService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  listar(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const avisos = await trx
        .selectFrom("pair_erasure_notices as n")
        .leftJoin("users as u", "u.id", "n.decided_by")
        .select([
          "n.id as id",
          "n.origin as origin",
          "n.user_id as userId",
          "n.pair_id as pairId",
          "n.erased_at as erasedAt",
          "n.created_at as receivedAt",
          "n.delivered_at as deliveredAt",
          "n.delivery_error as deliveryError",
          "n.decision as decision",
          "n.decision_reason as decisionReason",
          "n.decided_at as decidedAt",
          "u.name as decidedByName",
        ])
        .orderBy("n.created_at", "desc")
        .execute();
      const requests = [];
      for (const a of avisos.filter((x) => x.origin === "presales")) {
        const opportunities = await mensagensDoAviso(trx, a)
          .innerJoin("opportunities as o", "o.id", "m.opportunity_id")
          .select(["o.id as id", "o.name as name"])
          .select((eb) => eb.fn.countAll<string>().as("messages"))
          .groupBy(["o.id", "o.name"])
          .orderBy("o.name")
          .execute();
        requests.push({
          id: a.id,
          source: "presales" as const,
          userId: a.userId,
          erasedAt: a.erasedAt,
          receivedAt: a.receivedAt,
          opportunities: opportunities.map((o) => ({ ...o, messages: Number(o.messages) })),
          messageCount: opportunities.reduce((soma, o) => soma + Number(o.messages), 0),
          decision: a.decision as DecisaoDoAviso | null,
          decisionReason: a.decisionReason,
          decidedAt: a.decidedAt,
          decidedByName: a.decidedByName,
        });
      }
      const undelivered = avisos
        .filter((a) => a.origin === "cmcrm" && !a.deliveredAt)
        .map((a) => ({ id: a.id, erasedAt: a.erasedAt, reason: a.deliveryError }));
      return { requests, undelivered };
    });
  }

  async decidir(
    tenantContext: TenantContext,
    id: string,
    decisao: DecisaoDoAviso,
    motivo: string | undefined,
  ): Promise<{ messages: number }> {
    const razao = motivo?.trim() || null;
    if (decisao === "keep" && !razao) {
      throw new BadRequestException("Para manter, escreva o motivo.");
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      const aviso = await trx
        .selectFrom("pair_erasure_notices")
        .select(["user_id as userId", "pair_id as pairId"])
        .where("id", "=", id)
        .where("origin", "=", "presales")
        .executeTakeFirst();
      if (!aviso) throw new NotFoundException("Pedido não encontrado.");
      // A posse vem antes do efeito: duas decisões ao mesmo tempo, só uma vale.
      const posse = await trx
        .updateTable("pair_erasure_notices")
        .set({
          decision: decisao,
          decision_reason: decisao === "keep" ? razao : null,
          decided_by: tenantContext.actorUserId ?? null,
          decided_at: new Date().toISOString(),
        })
        .where("id", "=", id)
        .where("decision", "is", null)
        .returning("id")
        .executeTakeFirst();
      if (!posse) throw new ConflictException("Este pedido já foi decidido.");

      const alvo = await mensagensDoAviso(trx, aviso)
        .select(["m.id as id", "m.thread_id as threadId"])
        .execute();
      if (decisao !== "keep" && alvo.length > 0) {
        await this.aplicar(trx, tenantContext.organizationId, alvo, decisao);
      }
      await inserirEvento(trx, tenantContext, {
        action: "privacy.pair_erasure_decided",
        entityTable: "pair_erasure_notices",
        entityId: id,
        detalhes: {
          decisao,
          mensagens: alvo.length,
          ...(decisao === "keep" ? { motivo: razao } : {}),
        },
      });
      return { messages: alvo.length };
    });
  }

  private async aplicar(
    trx: Transaction<Database>,
    organizationId: string,
    alvo: Array<{ id: string; threadId: string }>,
    decisao: Exclude<DecisaoDoAviso, "keep">,
  ) {
    const tiraTexto = decisao === "swap_name_remove_text";
    // Uma linha por vez: o texto cifrado é preso ao id da mensagem.
    for (const { id } of alvo) {
      const corpo = tiraTexto
        ? cifrarTexto(organizationId, "opportunity_messages.body", id, REMOVED_MARK)
        : null;
      await trx
        .updateTable("opportunity_messages")
        .set({
          sender_display_name: NOME_ELIMINADO,
          privacy_acted_at: new Date().toISOString(),
          ...(corpo ? { body: corpo.valor, cifra_chave: corpo.chave } : {}),
        })
        .where("id", "=", id)
        .execute();
    }
    if (!tiraTexto) return;
    // A prévia da conversa repete o texto da última mensagem: refaz pelas que sobraram.
    for (const threadId of new Set(alvo.map((m) => m.threadId))) {
      const ultima = await trx
        .selectFrom("opportunity_messages")
        .select(["id", "body", "cifra_chave as chave"])
        .where("thread_id", "=", threadId)
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst();
      const lido = lerTexto(
        organizationId,
        "opportunity_messages.body",
        ultima?.id ?? "",
        ultima?.body ?? null,
        ultima?.chave ?? null,
      );
      // Última mensagem que não abre: a prévia fica vazia, sem repetir o texto anterior.
      const texto = lido.ilegivel ? "" : (lido.texto ?? "");
      const previa = cifrarTexto(
        organizationId,
        "opportunity_message_threads.preview",
        threadId,
        texto.trim().slice(0, 140),
      );
      await trx
        .updateTable("opportunity_message_threads")
        .set({ last_message_preview: previa.valor, cifra_chave: previa.chave })
        .where("id", "=", threadId)
        .execute();
    }
  }
}
