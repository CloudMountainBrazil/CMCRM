import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PresalesInboundEmailService } from "./presales-inbound-email.service.js";
import {
  avaliarOrdem,
  MARCOS_FORTES,
  ROTULO_DO_STATUS_NO_CRM,
  STATUS_NO_CRM,
  tituloDoMarco,
  TRANSICAO,
  validarEstadoDoProjeto,
  validarEvento,
  validarProposta,
  type ErroDoContrato,
  type EstadoRemoto,
  type ItemDeProposta,
  type PropostaValidada,
  type StatusDeProposta,
} from "./inbound-contract.js";
import { buildStorageKey, putObject } from "../documents/storage/filesystem-storage.js";
import { ValueTrailService } from "../value-trail/value-trail.service.js";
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
const ESCOPO_PROPOSTA = "demand_proposal";

/**
 * Os estados de proposta em que o valor SOBRESCREVE o da oportunidade (D21).
 *
 * Rascunho e revisão em curso ficam de fora: uma proposta em elaboração do outro lado não é
 * compromisso de preço nenhum, e deixá-la mexer no valor faria o pipeline do vendedor dançar a cada
 * salvamento lá. `expired` entra porque a proposta CHEGOU a valer aquele número; a validade ter
 * passado não desfaz o que foi oferecido.
 */
const VALOR_VALE: ReadonlySet<StatusDeProposta> = new Set<StatusDeProposta>([
  "approved",
  "sent",
  "accepted",
  "expired",
]);

/**
 * `proposals.conditions` é UM campo; o contrato traz dois. Juntar com rótulo é melhor do que
 * escolher um e perder o outro — e os dois continuam separados na proveniência, inteiros, para
 * quem precisar deles assim.
 */
function montarCondicoes(p: PropostaValidada): string | null {
  const partes: string[] = [];
  if (p.payment_terms) partes.push(`Pagamento: ${p.payment_terms}`);
  if (p.delivery_terms) partes.push(`Entrega: ${p.delivery_terms}`);
  return partes.length > 0 ? partes.join("\n\n") : null;
}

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
    @Inject(ValueTrailService) private readonly trilha: ValueTrailService,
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

        const mudanca: Record<string, unknown> = {};
        if (aplicaTransicao && alvo) {
          mudanca.remote_status = alvo;
          mudanca.remote_state_at = evento.occurred_at;
          if (alvo === "assigned") {
            mudanca.remote_assigned_to = evento.actor?.name ?? null;
            mudanca.remote_assigned_at = evento.occurred_at;
          }
          if (alvo === "returned") mudanca.remote_returned_reason = evento.reason ?? null;
        }
        // F5 (D19): o prazo viaja em TODO evento que o traz, e não só nos que movem o ciclo — um
        // `sla_breached` é ATIVIDADE, não muda estado, e é justamente o evento em que o vendedor
        // mais precisa ver o prazo certo.
        //
        // E é escrito mesmo quando o evento é retroativo, ao contrário do ciclo. A distinção não
        // é um detalhe: `occurred_at` é o instante do FATO, e `due_at` é um RETRATO do prazo
        // corrente no momento em que a mensagem foi enfileirada. Um `sla_breached` tem, por
        // construção, `occurred_at` no passado — é o instante em que o prazo venceu —, e recusar
        // o prazo dele por isso deixaria a tela do vendedor sem prazo exatamente na demanda
        // atrasada. A ordem está garantida do outro lado: a fila de saída entrega uma demanda por
        // vez, em ordem, e para no primeiro item que falha; o último `due_at` a chegar é o mais
        // novo.
        if (evento.due_at !== undefined) mudanca.remote_due_at = evento.due_at;

        if (Object.keys(mudanca).length > 0) {
          // Guardado contra objeto vazio: sem esta condição, um evento de
          // atividade sem `due_at` geraria `update ... set where id = ...`, que
          // o Postgres recusa com erro de sintaxe. É o mesmo defeito que a F4
          // pagou no PATCH de oportunidade.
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

        /*
         * F4 do doc 16 (D21): o `working_value` deixa de ser só guardado e passa a SOBRESCREVER o
         * valor da oportunidade, com origem `pricing` — distinta de `proposal`, porque uma
         * precificação em curso e uma proposta assinada não são a mesma promessa e o KPI precisa
         * saber a diferença.
         *
         * A F3 guardou este valor sem aplicar de propósito, e omitiu `value_trail_entry_id` pelo
         * mesmo motivo: valor sobrescrito sem trilha é exatamente o que a D21 existe para impedir.
         * Com a trilha de pé, os dois passam a valer — e o id volta ao chamador só quando o valor
         * MUDOU, que é o que o contrato diz ("presente quando o valor mudou").
         */
        const trilhaId = estado.working_value
          ? await this.trilha.registrarNaTransacao(trx, demanda.organizationId, {
              opportunityId: demanda.opportunityId,
              novoValor: estado.working_value.amount,
              moeda: estado.working_value.currency,
              origem: "pricing",
              nome: estado.owner?.name ?? null,
              demandId: demanda.id,
              nota: "valor em trabalho do projeto no Pre-Sales",
              ocorridoEm: estado.working_value.computed_at ?? null,
            })
          : null;

        const corpoResposta: Record<string, unknown> = {
          demand_ref: demanda.demandRef,
          presales_project_id: estado.presales_project_id,
          status: estado.status,
          technical_risks: estado.technical_risks.length,
          working_value_recorded: Boolean(estado.working_value),
          working_value_applied: trilhaId !== null,
        };
        if (trilhaId) corpoResposta.value_trail_entry_id = trilhaId;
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

  // ─── POST /demands/{ref}/proposals ───────────────────────────────────────────────────────────

  /**
   * A proposta que volta completa (D22), com itens que casam por código (D23) e a aprovação que o
   * CRM registra sem reabrir (D24).
   *
   * ## Onde ela é gravada, e por quê
   *
   * Em `proposals`/`proposal_items` — as tabelas reais do módulo `proposals`, as mesmas que a aba
   * Propostas da oportunidade lê. Uma tabela paralela daria duas listas de proposta na mesma
   * oportunidade e duas somas de valor; a D22 existe justamente para que o histórico de versões
   * seja um só. A ORIGEM fica em `presales_proposal_provenance`, e `proposals.origin` marca a
   * espécie em uma coluna, que é o que a alçada precisa ler sem pagar um join.
   *
   * ## O que ela deliberadamente NÃO faz
   *
   * Não chama `ProposalsService.submitForSending`, que é onde vive o teto de desconto do CRM. É a
   * D24 dita em código: a proposta já passou por um fluxo de aprovação do outro lado, e submetê-la
   * ao nosso criaria uma segunda aprovação para o mesmo compromisso comercial. O teto continua
   * valendo, inteiro, para as propostas nascidas aqui — e há prova disso, porque "não reabre" e
   * "deixou de existir" se parecem muito quando ninguém mede.
   */
  async registrarProposta(
    _par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef);
    if (!demanda) return this.naoEncontrada();

    const validado = validarProposta(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const proposta = validado.valor;

    const tenant = { organizationId: demanda.organizationId };
    const hash = hashDoCorpo(corpo);

    const reserva = await withTenant(this.db, tenant, (trx) =>
      reservarIdempotencia(trx, demanda.organizationId, ESCOPO_PROPOSTA, chave, hash),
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

    let resposta: RespostaDaPorta;
    try {
      resposta = await withTenant(this.db, tenant, async (trx) => {
        // O 409 do contrato: "versão já registrada com conteúdo diferente". A mesma versão com o
        // MESMO conteúdo é uma reentrega — e ela já teria sido resolvida pela idempotência acima,
        // a menos que o outro lado tenha gerado uma chave nova para o mesmo fato. Comparar o
        // conteúdo, e não só a existência, é o que separa os dois casos sem chutar.
        const jaExiste = await trx
          .selectFrom("presales_proposal_provenance")
          .innerJoin("proposals", "proposals.id", "presales_proposal_provenance.proposal_id")
          .select([
            "presales_proposal_provenance.id as id",
            "presales_proposal_provenance.proposal_id as proposal_id",
            "presales_proposal_provenance.presales_version as presales_version",
            "presales_proposal_provenance.presales_status as presales_status",
            "presales_proposal_provenance.items_matched as items_matched",
            "presales_proposal_provenance.items_unmatched as items_unmatched",
            "presales_proposal_provenance.document_filename as document_filename",
            "presales_proposal_provenance.document_mime_type as document_mime_type",
            "presales_proposal_provenance.document_sha256 as document_sha256",
            "proposals.version as crm_version",
            "proposals.sent_at as sent_at_atual",
          ])
          .where("presales_proposal_provenance.demand_id", "=", demanda.id)
          .where(
            "presales_proposal_provenance.presales_proposal_id",
            "=",
            proposta.presales_proposal_id,
          )
          .where("presales_proposal_provenance.presales_version", "=", proposta.version)
          .executeTakeFirst();

        if (jaExiste) {
          const igual = await this.mesmaProposta(trx, jaExiste.proposal_id, proposta);
          if (!igual) {
            const conflito = erro(409, {
              error: "proposal_version_conflict",
              message: `A versão ${proposta.version} desta proposta já foi registrada com conteúdo diferente.`,
            });
            await concluirIdempotencia(
              trx,
              demanda.organizationId,
              ESCOPO_PROPOSTA,
              chave,
              conflito.status,
              conflito.corpo,
            );
            return conflito;
          }

          /*
           * Mesma versão, mesmo CONTEÚDO, ESTADO novo.
           *
           * Não é versão nova (o conteúdo comercial não mudou) e não é conflito (nada foi
           * reescrito com valor diferente) — é a MESMA proposta andando no fluxo do outro lado:
           * `draft → in_approval → approved → sent`. Tratar isso como repetição, que foi o que a
           * primeira versão desta fase fez, deixava a proposta congelada em "rascunho" no CRM para
           * sempre: o vendedor via a proposta chegar e nunca a via ser enviada. A prova ponta a
           * ponta pegou exatamente isso, e é por isso que ela percorre os quatro estados.
           *
           * O que muda: o estado, o carimbo de aprovação (que só existe a partir de `approved`) e
           * a declaração de documento. O que NÃO muda: os itens e o valor — se eles mudassem, o
           * `mesmaProposta` acima já teria devolvido 409.
           */
          const estadoNovo = jaExiste.presales_status !== proposta.status;
          if (estadoNovo) {
            await trx
              .updateTable("proposals")
              .set({
                status: STATUS_NO_CRM[proposta.status],
                sent_at:
                  proposta.status === "sent" ? new Date().toISOString() : jaExiste.sent_at_atual,
              } as never)
              .where("id", "=", jaExiste.proposal_id)
              .execute();

            await trx
              .updateTable("presales_proposal_provenance")
              .set({
                presales_status: proposta.status,
                approved_by_name: proposta.approval?.approved_by?.name ?? null,
                approved_by_presales_user_id:
                  proposta.approval?.approved_by?.presales_user_id ?? null,
                approved_by_crm_user_id: proposta.approval?.approved_by?.crm_user_id ?? null,
                approved_at: proposta.approval?.approved_at ?? null,
                approval_max_discount_percent: proposta.approval?.max_discount_percent ?? null,
                document_filename: proposta.document?.filename ?? jaExiste.document_filename,
                document_mime_type: proposta.document?.mime_type ?? jaExiste.document_mime_type,
                document_sha256: proposta.document?.sha256 ?? jaExiste.document_sha256,
              } as never)
              .where("id", "=", jaExiste.id)
              .execute();
          }

          // O valor só passa a valer quando o ESTADO passa a valer: um rascunho que vira aprovado
          // é o instante em que aquele número deixa de ser rascunho (D21).
          const valorPassaAValer =
            estadoNovo &&
            VALOR_VALE.has(proposta.status) &&
            !VALOR_VALE.has(jaExiste.presales_status as StatusDeProposta);
          const trilhaDoEstado = valorPassaAValer
            ? await this.trilha.registrarNaTransacao(trx, demanda.organizationId, {
                opportunityId: demanda.opportunityId,
                novoValor: proposta.total_value,
                moeda: proposta.currency,
                origem: "proposal",
                nome: proposta.approval?.approved_by?.name ?? null,
                demandId: demanda.id,
                proposalId: jaExiste.proposal_id,
                nota: `proposta ${proposta.presales_proposal_id} v${proposta.version} (${proposta.status})`,
              })
            : null;

          if (estadoNovo) {
            await trx
              .updateTable("opportunities")
              .set({
                latest_proposal_summary: `Proposta v${jaExiste.crm_version} • ${ROTULO_DO_STATUS_NO_CRM[STATUS_NO_CRM[proposta.status]] ?? STATUS_NO_CRM[proposta.status]} • ${proposta.currency} ${proposta.total_value.toFixed(2)} • Pre-Sales`,
              })
              .where("id", "=", demanda.opportunityId)
              .execute();
          }

          const repetida: RespostaDaPorta = {
            status: 201,
            corpo: {
              crm_proposal_id: jaExiste.proposal_id,
              version: jaExiste.presales_version,
              items_matched: jaExiste.items_matched,
              items_unmatched: jaExiste.items_unmatched,
              status_updated: estadoNovo,
              ...(trilhaDoEstado ? { value_trail_entry_id: trilhaDoEstado } : {}),
            },
          };
          await concluirIdempotencia(
            trx,
            demanda.organizationId,
            ESCOPO_PROPOSTA,
            chave,
            201,
            repetida.corpo,
          );
          return repetida;
        }

        // `proposals.version` é sequencial POR OPORTUNIDADE — é o número que o vendedor lê na aba
        // Propostas, e ele continua sendo calculado aqui do mesmo jeito que `ProposalsService`
        // calcula. A versão do contrato é outra coisa e mora na proveniência.
        const contagem = await trx
          .selectFrom("proposals")
          .select((eb) => eb.fn.countAll<number>().as("count"))
          .where("opportunity_id", "=", demanda.opportunityId)
          .executeTakeFirstOrThrow();
        const versaoNoCrm = Number(contagem.count) + 1;

        const criada = await trx
          .insertInto("proposals")
          .values({
            organization_id: demanda.organizationId,
            opportunity_id: demanda.opportunityId,
            version: versaoNoCrm,
            status: STATUS_NO_CRM[proposta.status],
            currency: proposta.currency,
            total_value: proposta.total_value,
            valid_until: proposta.valid_until ?? null,
            // As condições do contrato são dois campos; `proposals.conditions` é um. Juntá-los com
            // rótulo é melhor do que escolher um e perder o outro — e os dois seguem separados na
            // proveniência, para quem precisar deles inteiros.
            conditions: montarCondicoes(proposta) ?? null,
            // Nenhum usuário do CRM é apontado como autor: quem escreveu a proposta trabalha no
            // PreSales e pode não ter conta aqui (D34). O nome de quem aprovou fica na
            // proveniência, que é onde ele é verdade.
            responsible_user_id: null,
            created_by_user_id: null,
            sent_at: proposta.status === "sent" ? new Date().toISOString() : null,
            origin: "presales",
          } as never)
          .returning("id")
          .executeTakeFirstOrThrow();

        const { casados, soltos } = await this.gravarItens(
          trx,
          demanda.organizationId,
          criada.id,
          proposta.items,
        );

        await trx
          .insertInto("presales_proposal_provenance")
          .values({
            organization_id: demanda.organizationId,
            proposal_id: criada.id,
            demand_id: demanda.id,
            presales_proposal_id: proposta.presales_proposal_id,
            presales_version: proposta.version,
            presales_status: proposta.status,
            proposal_type: proposta.proposal_type ?? null,
            payment_terms: proposta.payment_terms ?? null,
            delivery_terms: proposta.delivery_terms ?? null,
            link: proposta.link ?? null,
            approved_by_name: proposta.approval?.approved_by?.name ?? null,
            approved_by_presales_user_id: proposta.approval?.approved_by?.presales_user_id ?? null,
            approved_by_crm_user_id: proposta.approval?.approved_by?.crm_user_id ?? null,
            approved_at: proposta.approval?.approved_at ?? null,
            approval_max_discount_percent: proposta.approval?.max_discount_percent ?? null,
            document_filename: proposta.document?.filename ?? null,
            document_mime_type: proposta.document?.mime_type ?? null,
            document_size_bytes: proposta.document?.size_bytes ?? null,
            document_sha256: proposta.document?.sha256 ?? null,
            items_matched: casados,
            items_unmatched: soltos,
          } as never)
          .execute();

        // O valor da proposta SOBRESCREVE o da oportunidade (D21), e é aqui que a trilha ganha a
        // origem `proposal`. Um rascunho não sobrescreve nada: uma proposta em elaboração do outro
        // lado não é um compromisso de preço, e deixar um rascunho mexer no pipeline do vendedor
        // faria o funil dançar a cada salvamento lá.
        const valorVale = VALOR_VALE.has(proposta.status);
        const trilhaId = valorVale
          ? await this.trilha.registrarNaTransacao(trx, demanda.organizationId, {
              opportunityId: demanda.opportunityId,
              novoValor: proposta.total_value,
              moeda: proposta.currency,
              origem: "proposal",
              nome: proposta.approval?.approved_by?.name ?? null,
              demandId: demanda.id,
              proposalId: criada.id,
              nota: `proposta ${proposta.presales_proposal_id} v${proposta.version} (${proposta.status})`,
            })
          : null;

        // O resumo que a oportunidade mostra sem abrir a aba. Mesmo formato que
        // `ProposalsService` já usa, para as duas espécies de proposta lerem igual.
        await trx
          .updateTable("opportunities")
          .set({
            latest_proposal_summary: `Proposta v${versaoNoCrm} • ${ROTULO_DO_STATUS_NO_CRM[STATUS_NO_CRM[proposta.status]] ?? STATUS_NO_CRM[proposta.status]} • ${proposta.currency} ${proposta.total_value.toFixed(2)} • Pre-Sales`,
          })
          .where("id", "=", demanda.opportunityId)
          .execute();

        // Uma proposta que chega é notícia para quem enviou a demanda: `proposal_ready` é marco
        // forte no §2.8, e o evento correspondente pode nem ter chegado ainda (a fila do outro
        // lado é por demanda, e nada garante a ordem entre um evento e uma proposta).
        await this.avisarNoCrm(
          trx,
          demanda,
          "proposal_ready",
          `Versão ${proposta.version}, ${proposta.currency} ${proposta.total_value.toFixed(2)}`,
        );

        const corpoResposta: Record<string, unknown> = {
          crm_proposal_id: criada.id,
          version: proposta.version,
          items_matched: casados,
          items_unmatched: soltos,
        };
        // `value_trail_entry_id` só quando o valor MUDOU, como o contrato manda. Ausente significa
        // "não mudou", e não "não sei" — foi por não conseguir dizer isso que a F3 preferiu omiti-lo.
        if (trilhaId) corpoResposta.value_trail_entry_id = trilhaId;

        await concluirIdempotencia(
          trx,
          demanda.organizationId,
          ESCOPO_PROPOSTA,
          chave,
          201,
          corpoResposta,
        );
        return { status: 201, corpo: corpoResposta };
      });
    } catch (err) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, demanda.organizationId, ESCOPO_PROPOSTA, chave),
      ).catch(() => undefined);
      throw err;
    }

    if (resposta.status === 201) {
      void this.email
        .avisarMarcoForte({
          organizationId: demanda.organizationId,
          demandId: demanda.id,
          opportunityId: demanda.opportunityId,
          opportunityName: demanda.opportunityName,
          sentByUserId: demanda.sentByUserId,
          evento: "proposal_ready",
          motivo: `Versão ${proposta.version}, ${proposta.currency} ${proposta.total_value.toFixed(2)}`,
          quem: proposta.approval?.approved_by?.name ?? null,
        })
        .catch((err) =>
          this.logger.warn(
            `cdc16 F4: falha ao enviar o e-mail da proposta da demanda ${demanda.demandRef}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
    }

    return resposta;
  }

  /**
   * O casamento de itens por código (D23).
   *
   * O código casa contra `products.code` da organização, e nada é sincronizado: o item que casa
   * ganha `product_id`, o que não casa entra solto — e os DOIS guardam `external_code`, a cópia do
   * código que veio. Descartar o código do que não casou jogaria fora exatamente o dado que faria
   * o casamento acontecer no dia em que o produto fosse cadastrado.
   *
   * O preço e a descrição são sempre os do PreSales, mesmo quando o item casa. O catálogo do CRM
   * diz o preço de REFERÊNCIA; a proposta diz o preço acordado, e sobrepor um ao outro reescreveria
   * um compromisso comercial com um número de tabela.
   */
  private async gravarItens(
    trx: Transaction<Database>,
    organizationId: string,
    proposalId: string,
    itens: ItemDeProposta[],
  ): Promise<{ casados: number; soltos: number }> {
    if (itens.length === 0) return { casados: 0, soltos: 0 };

    const codigos = [...new Set(itens.map((i) => i.code).filter((c): c is string => !!c))];
    const catalogo = new Map<string, string>();
    if (codigos.length > 0) {
      const produtos = await trx
        .selectFrom("products")
        .select(["id", "code"])
        .where("code", "in", codigos)
        .execute();
      for (const p of produtos) catalogo.set(p.code, p.id);
    }

    let casados = 0;
    let soltos = 0;
    const linhas = itens.map((item) => {
      const produtoId = item.code ? (catalogo.get(item.code) ?? null) : null;
      if (produtoId) casados += 1;
      else soltos += 1;
      return {
        organization_id: organizationId,
        proposal_id: proposalId,
        product_id: produtoId,
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        discount_percent: item.discount_percent,
        line_total: item.line_total,
        // `discount_approved` marca desconto acima do teto DO CRM aprovado pelo fluxo DO CRM. Uma
        // proposta do PreSales nunca passa por esse fluxo (D24), então a marca não se aplica: ela
        // é sobre a alçada daqui, e mentir aqui faria a tela dizer que o comitê do CRM aprovou.
        discount_approved: false,
        external_code: item.code ?? null,
      };
    });

    await trx
      .insertInto("proposal_items")
      .values(linhas as never)
      .execute();
    return { casados, soltos };
  }

  /** Duas versões são a mesma quando valor, moeda e a lista de itens coincidem. */
  private async mesmaProposta(
    trx: Transaction<Database>,
    proposalId: string,
    proposta: PropostaValidada,
  ): Promise<boolean> {
    const atual = await trx
      .selectFrom("proposals")
      .select(["total_value", "currency"])
      .where("id", "=", proposalId)
      .executeTakeFirst();
    if (!atual) return false;
    if (Math.round(Number(atual.total_value) * 100) !== Math.round(proposta.total_value * 100)) {
      return false;
    }
    if (atual.currency !== proposta.currency) return false;

    const itens = await trx
      .selectFrom("proposal_items")
      .select(["description", "quantity", "unit_price", "line_total", "external_code"])
      .where("proposal_id", "=", proposalId)
      .orderBy("created_at")
      .execute();
    if (itens.length !== proposta.items.length) return false;

    const impressao = (d: string, q: number, u: number, t: number, c: string | null): string =>
      [d, Math.round(q * 1000), Math.round(u * 100), Math.round(t * 100), c ?? ""].join("|");
    const daqui = itens
      .map((i) =>
        impressao(
          i.description,
          Number(i.quantity),
          Number(i.unit_price),
          Number(i.line_total),
          i.external_code,
        ),
      )
      .sort();
    const delas = proposta.items
      .map((i) => impressao(i.description, i.quantity, i.unit_price, i.line_total, i.code ?? null))
      .sort();
    return daqui.every((v, idx) => v === delas[idx]);
  }

  // ─── PUT /demands/{ref}/proposals/{version}/document ──────────────────────────────────────────

  /**
   * O binário da proposta, que sobe SEPARADO do registro (regra 2 do §4 do plano).
   *
   * A idempotência aqui é o próprio `sha256` (mesma regra do upload de edital da F1), e não a
   * `Idempotency-Key`: o conteúdo de um arquivo É a sua identidade. Hash já conhecido devolve 200
   * sem regravar; hash diferente do declarado no `POST` é 422, porque um arquivo que não confere
   * com o que a proposta prometeu não é o documento daquela proposta.
   */
  async guardarDocumentoDaProposta(
    _par: VerifiedPair,
    demandRef: string,
    versaoBruta: string,
    conteudo: Buffer | undefined,
  ): Promise<RespostaDaPorta> {
    const demanda = await this.resolverDemanda(demandRef);
    if (!demanda) return this.naoEncontrada();

    const versao = Number.parseInt(versaoBruta, 10);
    if (!Number.isFinite(versao) || versao < 1) {
      return erro(422, {
        error: "invalid_payload",
        message: "A versão no caminho deve ser um inteiro >= 1.",
      });
    }

    if (!conteudo || conteudo.length === 0) {
      return erro(422, {
        error: "empty_body",
        message: "O corpo da requisição está vazio.",
      });
    }

    const tenant = { organizationId: demanda.organizationId };

    const registro = await withTenant(this.db, tenant, (trx) =>
      trx
        .selectFrom("presales_proposal_provenance")
        .select([
          "id",
          "document_sha256",
          "document_storage_key",
          "document_mime_type",
          "document_filename",
        ])
        .where("demand_id", "=", demanda.id)
        .where("presales_version", "=", versao)
        .orderBy("received_at", "desc")
        .executeTakeFirst(),
    );
    if (!registro) {
      return erro(404, {
        error: "proposal_not_found",
        message: "Nenhuma proposta com esta versão foi registrada para esta demanda.",
      });
    }
    if (!registro.document_sha256) {
      return erro(422, {
        error: "document_not_declared",
        message: "Esta versão da proposta não declarou documento no POST /proposals.",
      });
    }

    const sha = createHash("sha256").update(conteudo).digest("hex");
    if (sha !== registro.document_sha256) {
      return erro(422, {
        error: "sha256_mismatch",
        message: "O conteúdo enviado não corresponde ao sha256 declarado na proposta.",
        details: [`declarado: ${registro.document_sha256}`, `recebido: ${sha}`],
      });
    }

    if (registro.document_storage_key) {
      return {
        status: 200,
        corpo: {
          stored: false,
          sha256: sha,
          message: "Conteúdo já existente com o mesmo hash — nada foi regravado.",
        },
      };
    }

    const raiz = process.env.FILESYSTEM_STORAGE_ROOT;
    if (!raiz) {
      this.logger.error("cdc16 F4: FILESYSTEM_STORAGE_ROOT ausente; o documento não foi guardado");
      return erro(503, {
        error: "storage_unavailable",
        message: "Esta instalação não tem armazenamento de arquivos configurado.",
      });
    }

    // A chave NUNCA incorpora o nome do arquivo (CMCRM-P3-003): o nome é metadado de coluna, o
    // caminho é gerado.
    const chaveDeArmazenamento = buildStorageKey("presales-proposals", registro.id);
    await putObject(raiz, {
      organizationId: demanda.organizationId,
      key: chaveDeArmazenamento,
      data: conteudo,
      declaredMimeType: registro.document_mime_type ?? "application/octet-stream",
    });

    await withTenant(this.db, tenant, (trx) =>
      trx
        .updateTable("presales_proposal_provenance")
        .set({
          document_storage_key: chaveDeArmazenamento,
          document_size_bytes: conteudo.length,
          document_uploaded_at: new Date().toISOString(),
        } as never)
        .where("id", "=", registro.id)
        .execute(),
    );

    return {
      status: 201,
      corpo: { stored: true, sha256: sha, size_bytes: conteudo.length },
    };
  }
}
