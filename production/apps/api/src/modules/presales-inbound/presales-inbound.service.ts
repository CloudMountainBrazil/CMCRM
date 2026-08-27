import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PresalesInboundEmailService } from "./presales-inbound-email.service.js";
import {
  avaliarOrdem,
  MARCOS_FORTES,
  tituloDoMarco,
  TRANSICAO,
  validarEstadoDoProjeto,
  validarEvento,
  type ErroDoContrato,
  type EstadoRemoto,
} from "./inbound-contract.js";
import {
  concluirIdempotencia,
  hashDoCorpo,
  reservarIdempotencia,
  soltarIdempotencia,
} from "./inbound-idempotency.js";
import type { VerifiedPair } from "./pair-key-verifier.service.js";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014) — o RETORNO.
 *
 * A F2 abriu a ida: o CRM cria a demanda no PreSales e vai perguntando como ela está
 * (`reconciliarDemanda`). Perguntar tem um limite que só aparece com o produto em uso: entre a
 * pergunta e a resposta, o vendedor não sabe de nada, e o instante que o CRM registra é o da
 * pergunta, não o do fato. Esta porta inverte a direção — o PreSales conta, na hora, e carimba
 * QUANDO aconteceu (regra 3 do §4 do plano).
 *
 * ## O que este serviço decide
 *
 * Se o evento cabe no estado atual da demanda (o 409 do contrato), o que vira aviso e o que vira
 * só linha de timeline (D30). O que ele NÃO decide é se quem chamou tem par: isso é
 * `PairKeyVerifierService`, e a autoridade continua sendo o CMSaaS (D04).
 *
 * ## O que fica de fora, e por quê
 *
 * O `working_value` do estado do projeto é **guardado e não aplicado** à oportunidade. Sobrescrever
 * valor é a trilha de valor (D21), que é F4 — e um valor sobrescrito sem trilha é exatamente o que
 * D21 existe para impedir. Proposta com itens e versões também é F4; os cinco caminhos restantes
 * da spec não existem nesta fase, e a prova confere que respondem 404 com chave válida.
 */

export interface RespostaDaPorta {
  status: number;
  corpo: unknown;
}

const ESCOPO_EVENTO = "demand_event";
const ESCOPO_PROJETO = "demand_project";

function erro(status: number, corpo: ErroDoContrato): RespostaDaPorta {
  return { status, corpo };
}

interface DemandaResolvida {
  id: string;
  organizationId: string;
  opportunityId: string;
  opportunityName: string;
  demandRef: string;
  remoteStatus: EstadoRemoto | null;
  remoteStateAt: string | null;
  sentByUserId: string | null;
}

@Injectable()
export class PresalesInboundService {
  private readonly logger = new Logger(PresalesInboundService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PresalesInboundEmailService) private readonly email: PresalesInboundEmailService,
  ) {}

  /**
   * A demanda, e com ela a organização — resolvidas antes de existir tenant.
   *
   * Mesmo problema e mesma solução dos webhooks do Read.ai e do WhatsApp: `withScheduler` só para
   * a RESOLUÇÃO, lendo o mínimo, e toda escrita depois disso dentro de `withTenant`. A policy
   * `presales_demands_select_scheduler` da migration 0075 é o que torna esta leitura possível sem
   * um role com BYPASSRLS.
   */
  private async resolverDemanda(demandRef: string): Promise<DemandaResolvida | null> {
    const linha = await withScheduler(this.db, (trx) =>
      trx
        .selectFrom("presales_demands")
        .select([
          "id",
          "organization_id",
          "opportunity_id",
          "demand_ref",
          "remote_status",
          "remote_state_at",
          "sent_by_user_id",
        ])
        .where("demand_ref", "=", demandRef)
        .executeTakeFirst(),
    );
    if (!linha) return null;

    // O nome da oportunidade sai do envelope congelado, dentro do tenant já resolvido: é o que
    // dá texto ao aviso ("Pré-vendas assumiu a demanda de X") sem uma segunda tabela no caminho.
    const nome = await withTenant(
      this.db,
      { organizationId: linha.organization_id },
      async (trx) => {
        const d = await trx
          .selectFrom("presales_demands")
          .select("envelope")
          .where("id", "=", linha.id)
          .executeTakeFirst();
        const envelope = (d?.envelope ?? {}) as { opportunity?: { name?: string } };
        return envelope?.opportunity?.name ?? "";
      },
    );

    return {
      id: linha.id,
      organizationId: linha.organization_id,
      opportunityId: linha.opportunity_id,
      opportunityName: nome || "uma oportunidade",
      demandRef: linha.demand_ref,
      remoteStatus: (linha.remote_status as EstadoRemoto | null) ?? null,
      remoteStateAt: linha.remote_state_at
        ? new Date(linha.remote_state_at as unknown as string).toISOString()
        : null,
      sentByUserId: linha.sent_by_user_id,
    };
  }

  private naoEncontrada(): RespostaDaPorta {
    // 404 com o corpo de erro do contrato — a demanda não existe PARA ESTE PAR, que é o que o
    // `NotFound` da spec descreve.
    return erro(404, {
      error: "demand_not_found",
      message: "No demand with this reference exists for this pair.",
    });
  }

  private chaveAusente(): RespostaDaPorta {
    return erro(400, {
      error: "idempotency_key_required",
      message: "Idempotency-Key header is required on writes.",
    });
  }

  // ─── POST /demands/{ref}/events ──────────────────────────────────────────────────────────────

  async registrarEvento(
    // Não é lido, e continua na assinatura de propósito: nenhum caminho deste serviço pode ser
    // chamado sem um par já verificado, e um método que não pede o par aceitaria essa chamada.
    _par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef);
    if (!demanda) return this.naoEncontrada();

    const validado = validarEvento(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const evento = validado.valor;

    const tenant = { organizationId: demanda.organizationId };
    const hash = hashDoCorpo(corpo);

    const reserva = await withTenant(this.db, tenant, (trx) =>
      reservarIdempotencia(trx, demanda.organizationId, ESCOPO_EVENTO, chave, hash),
    );
    if (reserva.tipo === "repetida") return { status: reserva.status, corpo: reserva.corpo };
    if (reserva.tipo === "em_execucao") {
      return erro(409, {
        error: "idempotency_in_progress",
        message: "A request with this Idempotency-Key is still being processed.",
      });
    }
    if (reserva.tipo === "conflito") {
      return erro(409, {
        error: "idempotency_key_reused",
        message: "This Idempotency-Key was already used with a different body.",
      });
    }

    // O 409 de ordem é decidido DEPOIS da reserva de propósito: a reserva é o que impede que duas
    // entregas simultâneas do mesmo evento passem as duas pela avaliação e gravem duas linhas.
    const veredito = avaliarOrdem(demanda.remoteStatus, evento.event);
    if (veredito === "fora_de_ordem") {
      const resposta = erro(409, {
        error: "event_out_of_order",
        message: `A demanda está em "${demanda.remoteStatus ?? "queued"}" e não aceita o evento "${evento.event}".`,
      });
      await withTenant(this.db, tenant, (trx) =>
        concluirIdempotencia(
          trx,
          demanda.organizationId,
          ESCOPO_EVENTO,
          chave,
          resposta.status,
          resposta.corpo,
        ),
      );
      return resposta;
    }

    const alvo = TRANSICAO[evento.event];
    // Um evento antigo chegando atrasado entra na timeline e NÃO retrocede o estado. É a outra
    // metade de "o instante do fato, não o da chegada": se a ordem de chegada mandasse, uma
    // reentrega de `assigned` depois de `completed` desfaria a conclusão.
    const retroativo = demanda.remoteStateAt !== null && evento.occurred_at < demanda.remoteStateAt;
    const aplicaTransicao = veredito === "aplicar" && alvo !== null && !retroativo;

    let resposta: RespostaDaPorta;
    try {
      resposta = await withTenant(this.db, tenant, async (trx) => {
        const inserido = await trx
          .insertInto("presales_demand_events")
          .values({
            organization_id: demanda.organizationId,
            demand_id: demanda.id,
            event: evento.event,
            occurred_at: evento.occurred_at,
            is_milestone: evento.is_milestone,
            actor_name: evento.actor?.name ?? null,
            actor_presales_user_id: evento.actor?.presales_user_id ?? null,
            actor_crm_user_id: evento.actor?.crm_user_id ?? null,
            note: evento.note ?? null,
            reason: evento.reason ?? null,
            elapsed_since_sent_seconds: evento.elapsed_since_sent_seconds ?? null,
            elapsed_since_assigned_seconds: evento.elapsed_since_assigned_seconds ?? null,
            idempotency_key: chave,
          })
          .returning("id")
          .executeTakeFirstOrThrow();

        if (aplicaTransicao && alvo) {
          const mudanca: Record<string, unknown> = {
            remote_status: alvo,
            remote_state_at: evento.occurred_at,
          };
          if (alvo === "assigned") {
            mudanca.remote_assigned_to = evento.actor?.name ?? null;
            mudanca.remote_assigned_at = evento.occurred_at;
          }
          if (alvo === "returned") mudanca.remote_returned_reason = evento.reason ?? null;
          await trx
            .updateTable("presales_demands")
            .set(mudanca as never)
            .where("id", "=", demanda.id)
            .execute();
        }

        if (evento.is_milestone) {
          await this.avisarNoCrm(trx, demanda, evento.event, evento.reason ?? evento.note ?? null);
        }

        const corpoResposta = {
          event_id: inserido.id,
          demand_ref: demanda.demandRef,
          applied: aplicaTransicao,
          remote_status: aplicaTransicao && alvo ? alvo : demanda.remoteStatus,
        };
        await concluirIdempotencia(
          trx,
          demanda.organizationId,
          ESCOPO_EVENTO,
          chave,
          202,
          corpoResposta,
        );
        return { status: 202, corpo: corpoResposta };
      });
    } catch (err) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, demanda.organizationId, ESCOPO_EVENTO, chave),
      ).catch(() => undefined);
      throw err;
    }

    // O e-mail sai FORA da transação e sem prender a resposta: a porta responde 202 ("evento
    // registrado"), e o registro é o que foi prometido. Um SMTP lento não pode virar timeout do
    // outro lado, e uma falha de envio não pode desfazer um fato que já aconteceu.
    if (MARCOS_FORTES.has(evento.event)) {
      void this.email
        .avisarMarcoForte({
          organizationId: demanda.organizationId,
          demandId: demanda.id,
          opportunityId: demanda.opportunityId,
          opportunityName: demanda.opportunityName,
          sentByUserId: demanda.sentByUserId,
          evento: evento.event,
          motivo: evento.reason ?? evento.note ?? null,
          quem: evento.actor?.name ?? null,
        })
        .catch((err) =>
          this.logger.warn(
            `cdc16 F3: falha ao enviar o e-mail do marco ${evento.event} da demanda ${demanda.demandRef}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
    }

    return resposta;
  }

  /**
   * O aviso dentro do CRM (D30).
   *
   * Vai para quem enviou, quando o CRM sabe quem foi; para os administradores da organização
   * quando não sabe. Nunca para ninguém: um marco que não avisa é um marco que não existe para o
   * vendedor.
   */
  private async avisarNoCrm(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    evento: string,
    detalhe: string | null,
  ): Promise<void> {
    const titulo = tituloDoMarco(evento as never, demanda.opportunityName);
    const base = {
      organization_id: demanda.organizationId,
      kind: "presales_demand",
      title: titulo,
      body: detalhe,
      route: `/opportunities/${demanda.opportunityId}`,
      source_table: "presales_demands",
      source_id: demanda.id,
    };

    if (demanda.sentByUserId) {
      const existe = await trx
        .selectFrom("users")
        .select("id")
        .where("id", "=", demanda.sentByUserId)
        .executeTakeFirst();
      if (existe) {
        await trx
          .insertInto("notifications")
          .values({ ...base, user_id: demanda.sentByUserId })
          .execute();
        return;
      }
    }

    const admins = await trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .execute();
    if (admins.length === 0) return;
    await trx
      .insertInto("notifications")
      .values(admins.map((a) => ({ ...base, user_id: a.id })))
      .execute();
  }

  // ─── PUT /demands/{ref}/project ──────────────────────────────────────────────────────────────

  async aplicarEstadoDoProjeto(
    _par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef);
    if (!demanda) return this.naoEncontrada();

    const validado = validarEstadoDoProjeto(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const estado = validado.valor;

    const tenant = { organizationId: demanda.organizationId };
    const hash = hashDoCorpo(corpo);

    const reserva = await withTenant(this.db, tenant, (trx) =>
      reservarIdempotencia(trx, demanda.organizationId, ESCOPO_PROJETO, chave, hash),
    );
    if (reserva.tipo === "repetida") return { status: reserva.status, corpo: reserva.corpo };
    if (reserva.tipo === "em_execucao") {
      return erro(409, {
        error: "idempotency_in_progress",
        message: "A request with this Idempotency-Key is still being processed.",
      });
    }
    if (reserva.tipo === "conflito") {
      return erro(409, {
        error: "idempotency_key_reused",
        message: "This Idempotency-Key was already used with a different body.",
      });
    }

    try {
      return await withTenant(this.db, tenant, async (trx) => {
        const valores = {
          organization_id: demanda.organizationId,
          demand_id: demanda.id,
          presales_project_id: estado.presales_project_id,
          status: estado.status,
          owner_name: estado.owner?.name ?? null,
          owner_presales_user_id: estado.owner?.presales_user_id ?? null,
          owner_crm_user_id: estado.owner?.crm_user_id ?? null,
          scope_summary: estado.scope_summary ?? null,
          technical_risks: JSON.stringify(estado.technical_risks),
          poc: estado.poc ? JSON.stringify(estado.poc) : null,
          working_value: estado.working_value ? JSON.stringify(estado.working_value) : null,
          link: estado.link ?? null,
          applied_at: new Date().toISOString(),
        };

        // Select-then-write explícito, como a 0074 e a `platform_installation_status` já fazem —
        // o `PUT` substitui o retrato por completo, então o caminho de atualização reescreve
        // TODAS as colunas, inclusive as que sumiram do corpo. Um `set` parcial deixaria um risco
        // técnico antigo sobrevivendo a um retrato que já não o menciona.
        const existente = await trx
          .selectFrom("presales_demand_project_state")
          .select("id")
          .where("demand_id", "=", demanda.id)
          .executeTakeFirst();
        if (existente) {
          await trx
            .updateTable("presales_demand_project_state")
            .set(valores as never)
            .where("id", "=", existente.id)
            .execute();
        } else {
          await trx
            .insertInto("presales_demand_project_state")
            .values(valores as never)
            .execute();
        }

        // O id do projeto no PreSales também vai para a demanda: é por ele que a F2 já mostrava
        // o vínculo, e mantê-lo em um lugar só faria a tela ter de juntar duas fontes.
        await trx
          .updateTable("presales_demands")
          .set({ remote_project_id: estado.presales_project_id })
          .where("id", "=", demanda.id)
          .execute();

        // `value_trail_entry_id` fica FORA da resposta, e a ausência é a informação certa: o
        // contrato o declara "presente quando o valor mudou", e a trilha de valor é F4. Devolver
        // um id inventado faria o PreSales acreditar que o valor entrou na trilha.
        const corpoResposta = {
          demand_ref: demanda.demandRef,
          presales_project_id: estado.presales_project_id,
          status: estado.status,
          technical_risks: estado.technical_risks.length,
          working_value_recorded: Boolean(estado.working_value),
        };
        await concluirIdempotencia(
          trx,
          demanda.organizationId,
          ESCOPO_PROJETO,
          chave,
          200,
          corpoResposta,
        );
        return { status: 200, corpo: corpoResposta };
      });
    } catch (err) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, demanda.organizationId, ESCOPO_PROJETO, chave),
      ).catch(() => undefined);
      throw err;
    }
  }
}
