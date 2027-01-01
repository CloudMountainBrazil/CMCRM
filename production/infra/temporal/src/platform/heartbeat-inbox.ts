import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import type { Database } from "db";
import { organizacoesAgendadas } from "../shared/scheduled-organizations.js";
import { anotarSemProva, vereditoDaAssinatura } from "./sem-prova.js";
import {
  verifyCommandsSignature,
  verifyMessagesSignature,
  type HeartbeatCommand,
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
 * | assinatura inválida | **nada é executado nem confirmado**; fica registrado como recusado | **é persistida assim mesmo**, marcada |
 *
 * Não é inconsistência. Um comando manda a instalação FAZER algo (`apply_update` faz checkout,
 * build e restart), então sem assinatura nada roda. Mas recusar NÃO é gratuito: o CMSaaS marca o
 * comando como entregue no envio e não o reenvia sozinho. Por isso a recusa fica gravada em
 * `platform_commands` e na trilha, para alguém pedir o comando de novo. Uma mensagem é dado, e o CMSaaS grava a entrega no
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
 * O `ack` leva `completed` só para o que foi executado; o resto (sem executor, tipo desconhecido,
 * falha e `apply_update`, que só registra o pedido) vai como `failed`, com o motivo (LOTE11). Ele é
 * enviado mesmo quando o executor falha: o CMSaaS reentregar um comando que falha por motivo
 * permanente seria um laço.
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
export const TIPOS_COM_EXECUTOR = [
  "force_log_collection",
  "force_vulnerability_scan",
  "apply_update",
] as const;

export interface InboxDeps {
  /**
   * Confirma o comando no CMSaaS, com o desfecho no corpo — contrato 2/2 da idempotência (ordem
   * do dono, 10/10/2026): `status` fecha a reentrega do lado do CMSaaS, `reason` é o
   * `outcome_detail` (truncado em 500) para a tela dele não perder o "porquê". Injetável para o
   * teste provar o caminho sem rede.
   */
  ackCommand: (
    commandId: string,
    body: { status: "completed" | "failed"; reason?: string },
  ) => Promise<{ status?: number; ok: boolean; message?: string }>;
  /** Ausente = nenhum comando executa, e todos caem em `registrado_sem_executor`. */
  executores?: ExecutoresDeComando;
  verifyCommands?: (data: HeartbeatResponse) => boolean;
  verifyMessages?: (data: HeartbeatResponse) => boolean;
  novoId?: () => string;
  /**
   * LOTE11: a resposta não trouxe licença aceita (ausente, repetida, de outra instalação…). Os
   * comandos ficam registrados como recusados, sem executar nem confirmar. Mensagem continua
   * guardada (entrega única); a de outra instalação não é mostrada.
   */
  recusaDaResposta?: string;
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

export const DESFECHO_RECUSADO = "recusado_assinatura";

const DETALHE_RECUSADO =
  "Recusado: o CMSaaS não mandou, ou não confere, a assinatura que amarra o comando a esta instalação. Nada foi executado nem confirmado, e o CMSaaS não reenvia este comando sozinho: atualize o CMSaaS se preciso e peça o envio de novo por lá.";

const DETALHE_SEM_LICENCA =
  "Recusado: veio numa resposta sem licença válida e atual desta instalação. Nada foi executado nem confirmado.";

/** O conteúdo não foi verificado: só estes nomes chegam à tela; o resto vira `desconhecido`. */
const TIPOS_CONHECIDOS = new Set<string>([...TIPOS_COM_EXECUTOR, "force_kb_sync"]);

const MAXIMO_DE_RECUSADOS_POR_RODADA = 50;

/**
 * Grava o comando recusado (sem o `payload`, que não é confiável) e um evento na trilha de cada
 * organização, numa transação só. O mesmo id entregue de novo não repete nenhum dos dois.
 */
async function registrarRecusados(
  db: Kysely<Database>,
  comandos: HeartbeatCommand[],
  novoId: () => string,
  motivo: "assinatura_nao_conferiu" | "resposta_recusada",
): Promise<void> {
  if (comandos.length === 0) return;
  const organizacoes = await organizacoesAgendadas(db);
  await db.transaction().execute(async (trx) => {
    for (const comando of comandos.slice(0, MAXIMO_DE_RECUSADOS_POR_RODADA)) {
      const tipo = TIPOS_CONHECIDOS.has(comando.type) ? comando.type : "desconhecido";
      const gravado = await trx
        .insertInto("platform_commands")
        .values({
          id: novoId(),
          cmsaas_command_id: String(comando.id).slice(0, 200),
          type: tipo,
          payload: null,
          outcome: DESFECHO_RECUSADO,
          outcome_detail: motivo === "resposta_recusada" ? DETALHE_SEM_LICENCA : DETALHE_RECUSADO,
          started_at: null,
        })
        .onConflict((oc) => oc.column("cmsaas_command_id").doNothing())
        .returning("id")
        .executeTakeFirst();
      if (!gravado) continue;
      for (const organizacao of organizacoes) {
        await sql`select set_config('app.current_org_id', ${organizacao.id}, true)`.execute(trx);
        await trx
          .insertInto("audit_log")
          .values({
            organization_id: organizacao.id,
            actor_user_id: null,
            action: "platform.command.rejected",
            entity_table: "platform_commands",
            entity_id: gravado.id,
            changes: JSON.stringify({ evento: { type: tipo, motivo } }),
          })
          .execute();
      }
    }
  });
}

/** O que o CMCRM faz hoje com cada tipo de comando, e a partir de quando fará mais. */
const DETALHE_POR_TIPO: Record<string, string> = {
  // Fase 5: `apply_update` PASSOU a ter executor (`aplicarAtualizacao`), que registra a
  // solicitação e o plano por peça no histórico de atualizações. Este texto continua valendo
  // para o caminho em que o executor NÃO está injetado — o reenvio da mesma rodada, que roda
  // sem executores de propósito para não abrir recursão (ver `activities.ts`).
  apply_update:
    "Recebido e confirmado, mas NÃO aplicado: não existe servidor de produção do CMCRM. Nenhum executor de atualização estava disponível nesta rodada.",
  force_kb_sync:
    "Recebido e confirmado, mas NÃO executado: o CMCRM não sincroniza base de conhecimento com o CMSaaS.",
};

const DETALHE_EM_EXECUCAO =
  "Recebido e confirmado; a execução começou nesta mesma rodada de heartbeat e o desfecho é gravado ao final dela.";

const DETALHE_DESCONHECIDO =
  "Tipo de comando que esta versão do CMCRM não conhece — registrado e confirmado para não ficar sendo reentregue para sempre, sem nenhuma ação tomada.";

/**
 * O Schedule do heartbeat roda a cada 1800s com `OverlapPolicy.SKIP` — duas rodadas nunca se
 * sobrepõem. Uma linha ainda em `em_execucao` depois de um ciclo inteiro mais margem só pode
 * significar que o processo que a começou morreu; esse é o limite que separa "ainda rodando" de
 * "travou para sempre". Exportada para o teste usar o mesmo número, em vez de duplicá-lo.
 */
export const LIMITE_EM_EXECUCAO_MINUTOS = 60;

/** Desfechos que não mudam mais: a reentrega deles não chama executor de novo, só repete o ack. */
const DESFECHOS_TERMINAIS = ["executado", "nao_executado", "falhou", "registrado_sem_executor"];

/** O schema do ack do outro lado aceita `reason` com no máximo 500 caracteres. */
function truncarReason(detalhe: string | null): string | undefined {
  if (!detalhe) return undefined;
  return detalhe.length > 500 ? detalhe.slice(0, 500) : detalhe;
}

/**
 * `completed` só para o que foi feito. `apply_update` nunca: o executor só registra o pedido e o
 * plano (não há o que aplique) — inclusive nas linhas antigas gravadas como `executado`.
 */
function statusDoAck(outcome: string, tipo: string): "completed" | "failed" {
  return outcome === "executado" && tipo !== "apply_update" ? "completed" : "failed";
}

/**
 * Roda o executor, grava o desfecho na linha e devolve `[outcome, outcome_detail]` — é o que o
 * chamador usa para montar o corpo do ack. Separado do laço principal porque os dois caminhos que
 * chamam executor (comando novo e retomada de `em_execucao` travado) precisam do mesmo
 * try/grava/devolve.
 */
async function executarEGravar(
  db: Kysely<Database>,
  executor: () => Promise<string>,
  comando: HeartbeatCommand,
  idLocal: string,
  resultado: InboxResult,
): Promise<[string, string]> {
  try {
    const detalhe = await executor();
    const desfecho = comando.type === "apply_update" ? "nao_executado" : "executado";
    await db
      .updateTable("platform_commands")
      .set({ outcome: desfecho, outcome_detail: detalhe })
      .where("id", "=", idLocal)
      .execute();
    resultado.forcamentos.push({ idLocal, tipo: comando.type });
    return [desfecho, detalhe];
  } catch (erro) {
    // Falha do executor NÃO impede o ack. O CMSaaS reentregar um comando cujo executor falha
    // por um motivo permanente (Loki fora, registro do pnpm inacessível) seria um laço que
    // nunca fecha; o registro local guarda o motivo, que é onde ele é útil.
    const detalhe = `Recebido e confirmado, mas a execução FALHOU: ${erro instanceof Error ? erro.message : String(erro)}`;
    await db
      .updateTable("platform_commands")
      .set({ outcome: "falhou", outcome_detail: detalhe })
      .where("id", "=", idLocal)
      .execute();
    return ["falhou", detalhe];
  }
}

/**
 * Texto para exibir só de resposta desta instalação. Com a resposta recusada, vale apenas quando a
 * licença dela é de verdade uma licença e da instalação amarrada aqui (repetida, data errada).
 */
async function instalacaoConfirmada(
  db: Kysely<Database>,
  data: HeartbeatResponse,
  recusa: string | undefined,
): Promise<boolean> {
  if (!recusa) return true;
  if (["sem_licenca", "assinatura", "formato", "outra_instalacao"].includes(recusa)) return false;
  const linha = await db
    .selectFrom("platform_installation_status")
    .select("installation_id")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  return linha?.installation_id === data.license?.installation_id;
}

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
    commandsSignatureOk: verifyCmds(data),
    messagesSignatureOk:
      (await instalacaoConfirmada(db, data, deps.recusaDaResposta)) && verifyMsgs(data),
    comandosRecebidos: comandos.length,
    comandosRegistrados: 0,
    comandosConfirmados: 0,
    mensagensRecebidas: mensagens.length,
    mensagensNovas: 0,
    mensagensNaoVerificadas: 0,
    forcamentos: [],
  };

  // Resposta recusada já tem o motivo dela na tela; só a aceita diz o que falta de assinatura.
  if (!deps.recusaDaResposta) {
    await anotarSemProva(db, {
      comandos: vereditoDaAssinatura(
        resultado.commandsSignatureOk,
        data.commands_signature_v3,
        comandos.length > 0 || Boolean(data.latest_release),
      ),
      // Comandos conferidos provam o CMSaaS novo: sem mensagem agora, nada está deixando de chegar.
      mensagens: vereditoDaAssinatura(
        resultado.messagesSignatureOk || (resultado.commandsSignatureOk && mensagens.length === 0),
        data.messages_signature_v2,
        mensagens.length > 0,
      ),
    });
  }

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
  if (!resultado.commandsSignatureOk || deps.recusaDaResposta) {
    await registrarRecusados(
      db,
      comandos,
      novoId,
      resultado.commandsSignatureOk ? "resposta_recusada" : "assinatura_nao_conferiu",
    );
    return resultado;
  }

  for (const comando of comandos) {
    const jaRegistrado = await db
      .selectFrom("platform_commands")
      .select(["id", "ack_ok", "outcome", "outcome_detail", "started_at"])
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
    let outcomeAtual: string;
    let outcomeDetailAtual: string | null;

    // Recusado antes e agora assinado corretamente: vale como comando novo, na mesma linha.
    const recusadoAntes = jaRegistrado?.outcome === DESFECHO_RECUSADO ? jaRegistrado.id : null;

    if (jaRegistrado && !recusadoAntes) {
      // Reentrega. Não duplica a linha.
      if (jaRegistrado.ack_ok === true) continue;
      idLocal = jaRegistrado.id;

      if (DESFECHOS_TERMINAIS.includes(jaRegistrado.outcome)) {
        // Desfecho que já terminou: reexecutar aqui reexecutaria a cada reentrega — até ~336
        // vezes antes da expiração do CMSaaS (a cada 30min, por 7 dias). Só repete o ack guardado.
        outcomeAtual = jaRegistrado.outcome;
        outcomeDetailAtual = jaRegistrado.outcome_detail;
      } else {
        // outcome === "em_execucao": só reexecuta se o processo que começou morreu de verdade.
        const comecouRecentemente =
          jaRegistrado.started_at != null &&
          Date.now() - jaRegistrado.started_at.getTime() < LIMITE_EM_EXECUCAO_MINUTOS * 60 * 1000;
        if (comecouRecentemente) {
          // Ainda executando (ou parece estar): não terminou, e afirmar um desfecho aqui mentiria.
          continue;
        }
        // Sem executor nesta chamada não há o que retomar: fica para quem tem.
        if (!executor) continue;
        await db
          .updateTable("platform_commands")
          .set({ started_at: new Date().toISOString() })
          .where("id", "=", idLocal)
          .execute();
        [outcomeAtual, outcomeDetailAtual] = await executarEGravar(
          db,
          executor,
          comando,
          idLocal,
          resultado,
        );
      }
    } else {
      idLocal = recusadoAntes ?? novoId();
      const detalheInicial = executor
        ? DETALHE_EM_EXECUCAO
        : (DETALHE_POR_TIPO[comando.type] ?? DETALHE_DESCONHECIDO);
      const linha = {
        type: comando.type,
        payload: comando.payload === undefined ? null : JSON.stringify(comando.payload),
        // `em_execucao` é um estado transitório real, não um enfeite: o executor roda logo
        // abaixo e o desfeito final é gravado depois do reenvio do heartbeat. Se o processo
        // morrer no meio, a linha fica dizendo "estava executando quando parei" — que é a
        // verdade, e é melhor do que `executado` gravado antes da hora ou `sem_executor`
        // gravado sobre algo que começou.
        outcome: executor ? "em_execucao" : "registrado_sem_executor",
        outcome_detail: detalheInicial,
        started_at: executor ? new Date().toISOString() : null,
      };
      if (recusadoAntes) {
        await db.updateTable("platform_commands").set(linha).where("id", "=", idLocal).execute();
      } else {
        await db
          .insertInto("platform_commands")
          .values({ id: idLocal, cmsaas_command_id: comando.id, ...linha })
          .execute();
      }
      resultado.comandosRegistrados += 1;

      if (executor) {
        [outcomeAtual, outcomeDetailAtual] = await executarEGravar(
          db,
          executor,
          comando,
          idLocal,
          resultado,
        );
      } else {
        outcomeAtual = "registrado_sem_executor";
        outcomeDetailAtual = detalheInicial;
      }
    }

    const ack = await deps.ackCommand(comando.id, {
      status: statusDoAck(outcomeAtual, comando.type),
      reason: truncarReason(outcomeDetailAtual),
    });
    // 409 = o CMSaaS já considera o comando vencido: é encerramento, não falha — sem isso a
    // próxima reentrega tentaria ackar para sempre em vez de cair no `continue` lá de cima.
    const vencido = ack.status === 409;
    await db
      .updateTable("platform_commands")
      .set({
        acked_at: new Date().toISOString(),
        ack_ok: ack.ok || vencido,
        ack_error: ack.ok
          ? null
          : vencido
            ? "confirmação recusada: comando vencido (409) — CMSaaS já encerrou a entrega"
            : (ack.message ?? "confirmação recusada pelo CMSaaS"),
      })
      .where("id", "=", idLocal)
      .execute();
    if (ack.ok || vencido) resultado.comandosConfirmados += 1;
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
