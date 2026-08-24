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
 * ## Dois comandos passaram a ter executor na Fase 3, e dois continuam sem
 *
 * Este bloco dizia "nenhum comando é executado nesta fase", e isso **venceu em 23/08/2026**: a
 * Fase 3 ligou a coleta de logs e o scan de vulnerabilidade, então `force_log_collection` e
 * `force_vulnerability_scan` passaram a ter o que executar. O comentário foi reescrito, não
 * apagado — comentário afirmando premissa vencida já foi defeito nesta frente antes (ADR 0013
 * §2.7), e uma linha de `platform_commands` gravada hoje precisa ser legível daqui a um ano junto
 * com a que foi gravada ontem.
 *
 * | comando | o que acontece |
 * |---|---|
 * | `force_log_collection` | **executa**: recua o cursor de log e o heartbeat é reenviado nesta mesma rodada |
 * | `force_vulnerability_scan` | **executa**: invalida o cache do laudo e reenvia com `pnpm audit` recém-rodado |
 * | `apply_update` | **executa desde a Fase 5**, e o que ele executa é: validar o alvo, calcular o plano por peça (D7) a partir do diff git real, e registrar tudo no histórico com o desfecho `nao_aplicado` — porque não há servidor de produção do CMCRM para aplicar (D5). Aplicar de fato é o que falta, e o registro diz isso |
 * | `force_kb_sync` | não executa — o CMCRM não sincroniza base de conhecimento com o CMSaaS |
 *
 * `outcome` deixa de ser `registrado_sem_executor` para os dois primeiros e passa a contar o que
 * de fato aconteceu, incluindo quando o reenvio falha. Sem isso a tela do CMCRM continuaria
 * dizendo "não executado" sobre algo que executou, que é o mesmo defeito de sinal trocado que a
 * Fase 2 evitou do outro lado.
 *
 * O `ack` continua significando "recebi e resolvi o que fazer com isto" — a mesma semântica do
 * PreSales — e é enviado mesmo quando o executor falha: o CMSaaS reentregar um comando cujo
 * executor falha por um motivo permanente seria um laço.
 */

/**
 * O que o CMCRM sabe fazer quando o CMSaaS manda fazer. Injetável pelo mesmo motivo que
 * `ackCommand` é: o teste precisa provar que o comando certo aciona o executor certo, e que um
 * comando com assinatura inválida não aciona nenhum.
 *
 * Cada executor devolve o **detalhe em português** do que aconteceu, que vai direto para
 * `outcome_detail`. Quem executa é quem sabe descrever o efeito.
 */
export interface ExecutoresDeComando {
  forcarColetaDeLogs?: () => Promise<string>;
  forcarScanDeVulnerabilidade?: () => Promise<string>;
  /**
   * Fase 5 (D5/D7): recebe o `payload` do comando porque, ao contrário dos dois acima, ESTE
   * comando carrega para onde atualizar (`release_id`, `code_ref`) — um executor sem o payload
   * registraria "atualizar" sem dizer para quê.
   */
  aplicarAtualizacao?: (payload: unknown) => Promise<string>;
}

/** Tipos com executor. Fora desta lista, o comando é registrado e confirmado sem ação. */
export const TIPOS_COM_EXECUTOR = ["force_log_collection", "force_vulnerability_scan", "apply_update"] as const;

export interface InboxDeps {
  /** Confirma o comando no CMSaaS. Injetável para o teste provar o caminho sem rede. */
  ackCommand: (commandId: string) => Promise<{ ok: boolean; message?: string }>;
  /** Ausente = nenhum comando executa, e todos caem em `registrado_sem_executor`. */
  executores?: ExecutoresDeComando;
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
  /**
   * Comandos que dispararam executor nesta rodada, com o id LOCAL da linha em
   * `platform_commands`. Quem chamou usa isso para reenviar o heartbeat com o dado recém-coletado
   * e depois gravar o desfecho real — ver `registrarDesfechoDoForcamento`.
   */
  forcamentos: { idLocal: string; tipo: string }[];
}

/** O que o CMCRM faz hoje com cada tipo de comando, e a partir de quando fará mais. */
const DETALHE_POR_TIPO: Record<string, string> = {
  // Fase 5: `apply_update` PASSOU a ter executor (`aplicarAtualizacao`), que registra a
  // solicitação e o plano por peça no histórico de atualizações. Este texto continua valendo
  // para o caminho em que o executor NÃO está injetado — o reenvio da mesma rodada, que roda
  // sem executores de propósito para não abrir recursão (ver `activities.ts`).
  apply_update:
    "Recebido e confirmado, mas NÃO aplicado: não existe servidor de produção do CMCRM (decisão D5 do plano de integração). Nenhum executor de atualização estava disponível nesta rodada.",
  force_kb_sync:
    "Recebido e confirmado, mas NÃO executado: o CMCRM não sincroniza base de conhecimento com o CMSaaS.",
};

const DETALHE_EM_EXECUCAO =
  "Recebido e confirmado; a execução começou nesta mesma rodada de heartbeat e o desfecho é gravado ao final dela.";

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
    forcamentos: [],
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

    const executor =
      comando.type === "force_log_collection"
        ? deps.executores?.forcarColetaDeLogs
        : comando.type === "force_vulnerability_scan"
          ? deps.executores?.forcarScanDeVulnerabilidade
          : comando.type === "apply_update"
            ? // O único executor que precisa do payload: é ele que diz para onde atualizar.
              deps.executores?.aplicarAtualizacao
              ? () => deps.executores!.aplicarAtualizacao!(comando.payload)
              : undefined
            : undefined;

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
          // `em_execucao` é um estado transitório real, não um enfeite: o executor roda logo
          // abaixo e o desfeito final é gravado depois do reenvio do heartbeat. Se o processo
          // morrer no meio, a linha fica dizendo "estava executando quando parei" — que é a
          // verdade, e é melhor do que `executado` gravado antes da hora ou `sem_executor`
          // gravado sobre algo que começou.
          outcome: executor ? "em_execucao" : "registrado_sem_executor",
          outcome_detail: executor
            ? DETALHE_EM_EXECUCAO
            : (DETALHE_POR_TIPO[comando.type] ?? DETALHE_DESCONHECIDO),
        })
        .execute();
      resultado.comandosRegistrados += 1;
    }

    if (executor) {
      try {
        const detalhe = await executor();
        await db
          .updateTable("platform_commands")
          .set({ outcome: "executado", outcome_detail: detalhe })
          .where("id", "=", idLocal)
          .execute();
        resultado.forcamentos.push({ idLocal, tipo: comando.type });
      } catch (erro) {
        // Falha do executor NÃO impede o ack. O CMSaaS reentregar um comando cujo executor falha
        // por um motivo permanente (Loki fora, registro do pnpm inacessível) seria um laço que
        // nunca fecha; o registro local guarda o motivo, que é onde ele é útil.
        await db
          .updateTable("platform_commands")
          .set({
            outcome: "falhou",
            outcome_detail: `Recebido e confirmado, mas a execução FALHOU: ${erro instanceof Error ? erro.message : String(erro)}`,
          })
          .where("id", "=", idLocal)
          .execute();
      }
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

/**
 * Grava o desfecho do reenvio nas linhas dos comandos que o dispararam. Chamado pela Activity
 * depois de o heartbeat forçado ter ido (ou não ter conseguido ir).
 *
 * Existe separado porque a ordem importa: o comando é executado, o heartbeat é reenviado, e só
 * então dá para dizer se o dado recém-coletado chegou ao CMSaaS. Gravar "executado com sucesso"
 * antes do reenvio afirmaria o que ainda não aconteceu.
 */
export async function registrarDesfechoDoForcamento(
  db: Kysely<Database>,
  forcamentos: { idLocal: string; tipo: string }[],
  desfecho: string,
): Promise<void> {
  for (const f of forcamentos) {
    const atual = await db
      .selectFrom("platform_commands")
      .select("outcome_detail")
      .where("id", "=", f.idLocal)
      .executeTakeFirst();
    await db
      .updateTable("platform_commands")
      .set({ outcome_detail: `${atual?.outcome_detail ?? ""} ${desfecho}`.trim() })
      .where("id", "=", f.idLocal)
      .execute();
  }
}
