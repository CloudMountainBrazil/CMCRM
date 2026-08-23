import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "db";
import {
  verifyCommandsSignature,
  verifyMessagesSignature,
  type HeartbeatCommand,
  type HeartbeatLatestRelease,
  type HeartbeatMessage,
  type HeartbeatResponse,
} from "./cmsaas-client.js";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, itens 1 a 3 (ADR 0013 §2.2) — o
 * **ouvido** do CMCRM: o que fazer com `commands` e `messages` quando o heartbeat responde.
 *
 * Vive num arquivo próprio, e não dentro de `runCmsaasHeartbeat`, por um motivo prático: a prova
 * de fechamento desta fase inclui "um comando com assinatura inválida é recusado", e o plano é
 * explícito em dizer que isso **precisa de um teste, não de inspeção de código** — é a diferença
 * entre verificar e parecer que verifica. Uma função pura de I/O de banco + duas injeções é
 * testável; um trecho no meio de uma Activity que também faz `fetch` real não é.
 *
 * ## As duas assinaturas falham de maneiras diferentes, de propósito
 *
 * | | comando | mensagem |
 * |---|---|---|
 * | assinatura inválida | **nada é registrado, nada é confirmado** | **é persistida assim mesmo**, marcada |
 *
 * Não é inconsistência. Um comando manda a instalação FAZER algo (`apply_update` faz checkout,
 * build e restart): recusar é gratuito, porque sem ack o CMSaaS reenvia no heartbeat seguinte, e
 * um problema transitório se autocorrige. Uma mensagem é dado, e o CMSaaS grava a entrega no
 * instante em que a coloca no corpo da resposta — **a entrega é única**. Recusar uma mensagem
 * destrói o dado para sempre, sem ninguém saber. Então ela é gravada e o veredito da assinatura
 * vai gravado junto: quem decide se pode ser MOSTRADA é a camada de exibição.
 *
 * ## Nenhum comando é executado nesta fase
 *
 * `outcome = 'registrado_sem_executor'` para todos. O Sistema de Atualização é a Fase 5 e o modo
 * de produção do CMCRM está declaradamente fora da frente (D5, §5 do plano); a coleta de logs e o
 * scan de vulnerabilidade são a Fase 3. Confirmar ao CMSaaS significa "recebi e resolvi o que
 * fazer com isto" — que é a mesma semântica que o PreSales usa (ele confirma mesmo quando o
 * disparo não chegou a começar) — e `outcome_detail` diz, em português, o que aconteceu de fato,
 * para que daqui a três meses ninguém leia `completed` no CMSaaS como "foi atualizado".
 */

export interface InboxDeps {
  /** Confirma o comando no CMSaaS. Injetável para o teste provar o caminho sem rede. */
  ackCommand: (commandId: string) => Promise<{ ok: boolean; message?: string }>;
  verifyCommands?: (commands: HeartbeatCommand[], latestRelease: HeartbeatLatestRelease | null, signature: string | undefined) => boolean;
  verifyMessages?: (messages: HeartbeatMessage[], signature: string | undefined) => boolean;
  novoId?: () => string;
}

export interface InboxResult {
  commandsSignatureOk: boolean;
  messagesSignatureOk: boolean;
  /** Comandos que chegaram nesta resposta (0 quando a assinatura não confere: nem foram olhados). */
  comandosRecebidos: number;
  comandosRegistrados: number;
  comandosConfirmados: number;
  mensagensRecebidas: number;
  mensagensNovas: number;
  mensagensNaoVerificadas: number;
}

/** O que o CMCRM faz hoje com cada tipo de comando, e a partir de quando fará mais. */
const DETALHE_POR_TIPO: Record<string, string> = {
  apply_update:
    "Recebido e confirmado, mas NÃO aplicado: o Sistema de Atualização do CMCRM é a Fase 5 do plano de integração, e não há servidor de produção do CMCRM para aplicar (decisão D5).",
  force_log_collection:
    "Recebido e confirmado, mas NÃO executado: o envio de logs no heartbeat é a Fase 3 do plano de integração.",
  force_vulnerability_scan:
    "Recebido e confirmado, mas NÃO executado: o envio de vulnerabilidades no heartbeat é a Fase 3 do plano de integração.",
  force_kb_sync:
    "Recebido e confirmado, mas NÃO executado: o CMCRM não sincroniza base de conhecimento com o CMSaaS.",
};

const DETALHE_DESCONHECIDO =
  "Tipo de comando que esta versão do CMCRM não conhece — registrado e confirmado para não ficar sendo reentregue para sempre, sem nenhuma ação tomada.";

export async function processarEntradaDoHeartbeat(
  db: Kysely<Database>,
  data: HeartbeatResponse,
  deps: InboxDeps,
): Promise<InboxResult> {
  const verifyCmds = deps.verifyCommands ?? verifyCommandsSignature;
  const verifyMsgs = deps.verifyMessages ?? verifyMessagesSignature;
  const novoId = deps.novoId ?? (() => randomUUID());

  const comandos = data.commands ?? [];
  const mensagens = data.messages ?? [];

  const resultado: InboxResult = {
    commandsSignatureOk: verifyCmds(comandos, data.latest_release ?? null, data.commands_signature_v2),
    messagesSignatureOk: verifyMsgs(mensagens, data.messages_signature),
    comandosRecebidos: comandos.length,
    comandosRegistrados: 0,
    comandosConfirmados: 0,
    mensagensRecebidas: mensagens.length,
    mensagensNovas: 0,
    mensagensNaoVerificadas: 0,
  };

  // --- Mensagens: sempre persistidas, o veredito da assinatura vai junto ---------------------
  for (const mensagem of mensagens) {
    if (!resultado.messagesSignatureOk) resultado.mensagensNaoVerificadas += 1;

    const existente = await db
      .selectFrom("platform_messages")
      .select("id")
      .where("cmsaas_message_id", "=", mensagem.id)
      .executeTakeFirst();
    if (existente) continue;

    await db
      .insertInto("platform_messages")
      .values({
        id: novoId(),
        cmsaas_message_id: mensagem.id,
        audience: mensagem.audience,
        body: mensagem.body,
        remote_created_at: mensagem.created_at ?? null,
        expires_at: mensagem.expires_at ?? null,
        signature_ok: resultado.messagesSignatureOk,
      })
      .execute();
    resultado.mensagensNovas += 1;
  }

  // --- Comandos: falha fechada -----------------------------------------------------------------
  if (!resultado.commandsSignatureOk) return resultado;

  for (const comando of comandos) {
    const jaRegistrado = await db
      .selectFrom("platform_commands")
      .select(["id", "ack_ok"])
      .where("cmsaas_command_id", "=", comando.id)
      .executeTakeFirst();

    let idLocal: string;
    if (jaRegistrado) {
      // Reentrega. Não duplica a linha; se o ack anterior falhou, o `ack` é tentado de novo abaixo
      // — que é justamente o caso que a reentrega existe para resolver.
      if (jaRegistrado.ack_ok === true) continue;
      idLocal = jaRegistrado.id;
    } else {
      idLocal = novoId();
      await db
        .insertInto("platform_commands")
        .values({
          id: idLocal,
          cmsaas_command_id: comando.id,
          type: comando.type,
          payload: comando.payload === undefined ? null : JSON.stringify(comando.payload),
          outcome: "registrado_sem_executor",
          outcome_detail: DETALHE_POR_TIPO[comando.type] ?? DETALHE_DESCONHECIDO,
        })
        .execute();
      resultado.comandosRegistrados += 1;
    }

    const ack = await deps.ackCommand(comando.id);
    await db
      .updateTable("platform_commands")
      .set({
        acked_at: new Date().toISOString(),
        ack_ok: ack.ok,
        ack_error: ack.ok ? null : (ack.message ?? "confirmação recusada pelo CMSaaS"),
      })
      .where("id", "=", idLocal)
      .execute();
    if (ack.ok) resultado.comandosConfirmados += 1;
  }

  return resultado;
}
