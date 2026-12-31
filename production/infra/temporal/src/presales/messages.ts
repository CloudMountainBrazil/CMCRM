import { lerEstadoDoPar, lerTexto, resolvePairKey, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import { enviarMensagem, enviarLeitura, PortaIndisponivelError } from "./port-client.js";
import { notificarApiDaMensagem } from "../opportunity-messaging/notify-api-of-message-event.js";

/**
 * R10, contrato de mensagens v1: a saída persistente para o CMPCP. A linha da mensagem é a fila:
 * só vira `entregue` com recibo válido; o que pode dar certo depois continua `pendente` e vira
 * exceção, para o Temporal retentar; recusa definitiva vira `falhou`, com motivo legível.
 */
export type DesfechoDaMensagem = "entregue" | "falhou" | "lida_avisada" | "nada";

export interface MensagemInput {
  organizationId: string;
  messageId: string;
}

const RETENTAR = new Set([408, 425, 429]);

function motivoDaRecusa(status: number, codigo: string): string {
  if (codigo === "demand_not_found") return "O CMPCP não encontrou a demanda desta mensagem.";
  if (codigo === "demand_closed") return "A demanda foi encerrada no CMPCP.";
  if (status === 401 || status === 403) {
    return "O CMPCP recusou a ligação entre os dois produtos. Avise quem administra o sistema.";
  }
  if (codigo === "unsupported_version")
    return "O CMPCP está em uma versão que não recebe mensagens.";
  return `O CMPCP recusou a mensagem (código ${status}). Avise o suporte.`;
}

async function ler(db: Kysely<Database>, input: MensagemInput) {
  return withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .selectFrom("opportunity_messages as m")
      .innerJoin("presales_demands as d", "d.id", "m.demand_id")
      .select([
        "m.id as id",
        "m.opportunity_id as opportunityId",
        "m.sender_side as senderSide",
        "m.sender_user_id as senderUserId",
        "m.sender_display_name as senderName",
        "m.body as body",
        "m.cifra_chave as cifraChave",
        "m.created_at as createdAt",
        "m.delivery_status as deliveryStatus",
        "m.remote_message_id as remoteMessageId",
        "m.read_at as readAt",
        "m.read_reported_at as readReportedAt",
        "d.demand_ref as demandRef",
      ])
      .where("m.id", "=", input.messageId)
      .executeTakeFirst(),
  );
}

export async function entregarMensagem(
  db: Kysely<Database>,
  input: MensagemInput,
): Promise<DesfechoDaMensagem> {
  const m = await ler(db, input);
  if (!m) return "nada";
  const enviar = m.senderSide === "comercial" && m.deliveryStatus === "pendente";
  const avisar = m.senderSide === "presales" && m.remoteMessageId && m.readAt && !m.readReportedAt;
  if (!enviar && !avisar) return "nada";

  const gravar = async (valores: Record<string, unknown>) => {
    await withTenant(db, { organizationId: input.organizationId }, (trx) => {
      let q = trx
        .updateTable("opportunity_messages")
        .set(valores as never)
        .where("id", "=", m.id);
      if (enviar) q = q.where("delivery_status", "=", "pendente");
      return q.execute();
    });
    notificarApiDaMensagem({
      organizationId: input.organizationId,
      opportunityId: m.opportunityId,
    });
  };
  const falhar = async (motivo: string): Promise<DesfechoDaMensagem> => {
    await gravar({ delivery_status: "falhou", delivery_error: motivo });
    return "falhou";
  };

  const pairKey = await resolvePairKey(db);
  const par = await lerEstadoDoPar(db);
  if (!pairKey) {
    // O aviso de leitura espera um novo par; a mensagem falha, e a pessoa vê por quê.
    return enviar ? falhar("A ligação com o CMPCP foi desfeita.") : "nada";
  }
  if (!par.demandMessagesSupported) {
    // Par recém-trocado ainda não verificado: espera. Verificado e sem o anúncio: não envia.
    if (par.queueEnabled === null) throw new PortaIndisponivelError("par ainda não verificado");
    return enviar ? falhar("O CMPCP não recebe mensagens nesta versão.") : "nada";
  }

  if (enviar) {
    const lido = lerTexto(
      input.organizationId,
      "opportunity_messages.body",
      m.id,
      m.body,
      m.cifraChave,
    );
    // A marca de ilegível nunca vai ao outro lado no lugar da mensagem.
    if (lido.ilegivel) {
      return falhar("O texto desta mensagem não pôde ser aberto. Avise quem administra o sistema.");
    }
    const corpo = {
      schema_version: 1,
      message_id: m.id,
      demand_ref: m.demandRef,
      crm_opportunity_id: m.opportunityId,
      body: lido.texto,
      actor: { crm_user_id: m.senderUserId ?? "", name: m.senderName },
      sent_at: new Date(m.createdAt).toISOString(),
    };
    const r = await enviarMensagem(pairKey, m.demandRef, m.id, corpo);
    const codigo = r.corpo?.error ?? "";
    if (r.status === 200 || r.status === 201) {
      const recibo = r.corpo?.receipt_id;
      if (r.corpo?.message_id !== m.id || typeof recibo !== "string" || !recibo) {
        throw new PortaIndisponivelError("o CMPCP respondeu sem recibo válido");
      }
      await gravar({
        delivery_status: "entregue",
        delivery_error: null,
        delivered_at: new Date().toISOString(),
        remote_message_id: recibo,
      });
      return "entregue";
    }
    if (RETENTAR.has(r.status) || r.status >= 500 || codigo === "idempotency_in_progress") {
      throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status}`);
    }
    return falhar(motivoDaRecusa(r.status, codigo));
  }

  const r = await enviarLeitura(pairKey, m.demandRef, m.remoteMessageId!, {
    schema_version: 1,
    read_at: new Date(m.readAt!).toISOString(),
  });
  if (RETENTAR.has(r.status) || r.status >= 500) {
    throw new PortaIndisponivelError(`o CMPCP respondeu ${r.status}`);
  }
  // Recusa definitiva de um aviso de leitura não tem o que a pessoa fazer: encerra.
  await gravar({ read_reported_at: new Date().toISOString() });
  return "lida_avisada";
}

/**
 * O que sobrou de uma queda (API que gravou e não iniciou o workflow, Temporal fora): chamado a
 * cada heartbeat. O CMPCP deduplica por `message_id`, então repetir é seguro.
 */
export async function reenviarMensagensPendentes(db: Kysely<Database>): Promise<number> {
  if (!(await resolvePairKey(db))) return 0;
  const organizacoes = await organizacoesAgendadas(db);
  const antes = new Date(Date.now() - 60_000).toISOString();
  let feitas = 0;
  for (const { id: organizationId } of organizacoes) {
    const paradas = await withTenant(db, { organizationId }, (trx) =>
      trx
        .selectFrom("opportunity_messages")
        .select("id")
        .where((eb) =>
          eb.or([
            eb("delivery_status", "=", "pendente"),
            eb.and([
              eb("sender_side", "=", "presales"),
              eb("remote_message_id", "is not", null),
              eb("read_at", "is not", null),
              eb("read_reported_at", "is", null),
            ]),
          ]),
        )
        .where("created_at", "<", antes as never)
        .orderBy("created_at", "asc")
        .limit(50)
        .execute(),
    );
    for (const { id: messageId } of paradas) {
      try {
        if ((await entregarMensagem(db, { organizationId, messageId })) !== "nada") feitas++;
      } catch (err) {
        if (err instanceof PortaIndisponivelError) return feitas; // CMPCP fora: o próximo heartbeat tenta.
        // Falha só desta mensagem (ex.: chave de cifra): anota na linha e segue para as outras.
        console.error(
          `mensagem ${messageId} não enviada: ${err instanceof Error ? err.name : "erro"}`,
        );
        await withTenant(db, { organizationId }, (trx) =>
          trx
            .updateTable("opportunity_messages")
            .set({ delivery_error: "Não foi possível preparar o envio. Avise quem administra." })
            .where("id", "=", messageId)
            .where("delivery_status", "=", "pendente")
            .execute(),
        );
      }
    }
  }
  return feitas;
}
