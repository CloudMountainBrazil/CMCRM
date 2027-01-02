import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { sql, type Kysely, type Transaction } from "kysely";
import { whereOpportunityNotDeleted, withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { resolverUsuarioDoCrm, vincularPreVendasDaOportunidade } from "./presales-engineer-link.js";
import { PresalesInboundEmailService } from "./presales-inbound-email.service.js";
import {
  avaliarOrdem,
  deveAvisarNoSino,
  MARCOS_FORTES,
  STATUS_NO_CRM,
  tituloDaPropostaEntregue,
  corpoDaPropostaEntregue,
  tituloDaOportunidadeVindaDoPresales,
  tituloDoMarco,
  TRANSICAO,
  validarEstadoDoProjeto,
  validarBuscaDeEmpresa,
  validarCriacaoDeEmpresa,
  validarCriacaoDeOportunidade,
  validarEvento,
  validarProposta,
  confiancaDoNome,
  normalizarCnpj,
  raizDoCnpj,
  MAXIMO_DE_CANDIDATAS,
  type TipoDeCasamento,
  type ErroDoContrato,
  type EstadoRemoto,
  type NomeDeEvento,
  type ImpostosDoItem,
  type CbsIbs,
  cbsIbsEmOrdem,
  type ItemDeProposta,
  type PropostaValidada,
  type StatusDeProposta,
  TOLERANCIA_DE_RELOGIO_MS,
} from "./inbound-contract.js";
import { buildStorageKey, putObject } from "../documents/storage/filesystem-storage.js";
import { buildPresalesProposalSummary } from "../proposals/proposal-summary.js";
import { propostaSemPreco } from "../proposals/proposal-price.js";
import {
  descartarVersao,
  localizarVersaoDescartavel,
  STATUS_JA_ENVIADOS,
  type VersaoDescartavel,
} from "./proposal-discard.js";
import { ValueTrailService } from "../value-trail/value-trail.service.js";
import {
  resolverEtapaPorChave,
  resolverPipelineEEtapa,
} from "../opportunities/pipeline-routing.js";
import { EnrichmentService } from "../enrichment/enrichment.service.js";
import {
  ehUuid,
  OpportunityMessagingService,
  TEXTO_MAXIMO,
} from "../opportunity-messaging/opportunity-messaging.service.js";
import { inserirEvento } from "../audit/audit-event.service.js";
import {
  concluirIdempotencia,
  hashDoCorpo,
  reservarIdempotencia,
  soltarIdempotencia,
} from "./inbound-idempotency.js";
import type { VerifiedPair } from "./pair-key-verifier.service.js";
import { verticalRecebida } from "../verticals/vertical-choice.js";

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
// F6: os dois caminhos de escrita do caminho secundário. Escopos próprios porque a chave é do
// CHAMADOR e nada garante que ele não use a mesma para mensagens de espécies diferentes — o escopo
// é o que impede que uma criação de empresa devolva a resposta guardada de uma criação de
// oportunidade.
const ESCOPO_EMPRESA = "company_create";
const ESCOPO_OPORTUNIDADE = "opportunity_create";

/**
 * Os estados de proposta em que o valor SOBRESCREVE o da oportunidade (D21).
 *
 * Rascunho e revisão em curso ficam de fora: uma proposta em elaboração do outro lado não é
 * compromisso de preço nenhum, e deixá-la mexer no valor faria o pipeline do vendedor dançar a cada
 * salvamento lá. `approved` é aprovação INTERNA: mostra andamento e não mexe no valor (R2-07). Só a
 * proposta liberada (`sent` em diante) conta. `expired` entra porque a proposta CHEGOU a valer
 * aquele número; a validade ter passado não desfaz o que foi oferecido.
 */
/** CRM-FINAL3: estados do CRM em que a proposta já foi ao cliente e a versão não muda mais. */
const ENVIADA_AO_CLIENTE: ReadonlySet<string> = new Set(["enviada", "aceita", "recusada"]);

const VALOR_VALE: ReadonlySet<StatusDeProposta> = new Set<StatusDeProposta>([
  "sent",
  "accepted",
  "expired",
]);

/**
 * CMCRM-REV-A: a ordem dos estados DENTRO de uma versão. O envelope do CMPCP não traz revisão nem
 * instante do fato; o que ordena é `version` e o estado. Estado anterior chegando depois é entrega
 * atrasada: não rebaixa nem troca nada. `accepted` acima de `expired`: aceite não vira vencida.
 */
const ORDEM_DO_ESTADO: Record<StatusDeProposta, number> = {
  draft: 0,
  in_approval: 1,
  rejected: 2,
  revised: 3,
  approved: 4,
  sent: 5,
  expired: 6,
  accepted: 7,
};

/** O número desta proposta pode valer como valor da oportunidade? (ver `propostaSemPreco`) */
function carregaPreco(proposta: {
  proposal_type?: string | null;
  total_value: number;
  items: readonly unknown[];
}): boolean {
  return !propostaSemPreco(proposta.proposal_type, proposta.total_value, proposta.items.length);
}

/**
 * A etapa para a qual cada evento do PreSales empurra a oportunidade — mapeamento pedido pelo
 * dono, textual: "quando o Prevendas no presales assume o projeto, deveria ir pro diagnostico;
 * quando a proposta volta do presales, pressupoe que ja foi enviada para o cliente" (= Proposta
 * Enviada).
 *
 * `in_analysis` fica na MESMA etapa de `assigned`: é aprofundamento do diagnóstico já em curso,
 * não um marco novo do funil — e mapeá-lo de novo é inofensivo, porque a etapa nunca RETROCEDE
 * (a comparação é sempre por `stage_order`, dentro da transação do evento).
 *
 * O envio do CRM para o PreSales (que levaria a Qualificação, pelo mesmo texto do dono) não é um
 * evento VINDO do PreSales — é ação do próprio CRM, em outro caminho de código — e por isso fica
 * de fora deste mapa.
 */
export const ETAPA_DO_EVENTO: Partial<Record<NomeDeEvento, string>> = {
  assigned: "diagnostico",
  in_analysis: "diagnostico",
  proposal_ready: "proposta-enviada",
  proposal_sent: "proposta-enviada",
};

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

function jsonDeCbsIbs(v: CbsIbs | null | undefined): string | null {
  return v ? JSON.stringify(cbsIbsEmOrdem(v)) : null;
}

/** LOTE24: a chave de um item da reentrega (a mesma impressão de `mesmosItens`). */
function chaveDoItem(d: string, q: number, u: number, t: number, c: string | null): string {
  return [d, Math.round(q * 1000), Math.round(u * 100), Math.round(t * 100), c ?? ""].join("|");
}

/**
 * CRM-ENT2: os opcionais do item como colunas de `proposal_items`. Ausente vira NULL — nunca zero,
 * porque zero é um imposto de verdade. `taxes` sai em ordem fixa de chaves, para que a comparação
 * da reentrega (texto contra texto) não dependa da ordem em que o JSON chegou. Margem, custo e
 * markup não passam por aqui: `itemDeProposta` nem os lê.
 */
function camposOpcionaisDoItem(
  item: Pick<
    ItemDeProposta,
    | "part_number"
    | "manufacturer"
    | "unit"
    | "category"
    | "specification"
    | "confidence"
    | "tax_percent"
    | "taxes"
    | "ibs_cbs"
  >,
): {
  part_number: string | null;
  manufacturer: string | null;
  unit: string | null;
  category: string | null;
  specification: string | null;
  confidence: number | null;
  tax_percent: number | null;
  taxes: string | null;
  ibs_cbs: string | null;
} {
  const t: ImpostosDoItem | undefined = item.taxes;
  const ordenado = t
    ? {
        ...(t.icms !== undefined ? { icms: t.icms } : {}),
        ...(t.ipi !== undefined ? { ipi: t.ipi } : {}),
        ...(t.ipi_value !== undefined ? { ipi_value: t.ipi_value } : {}),
        ...(t.pis_cofins !== undefined ? { pis_cofins: t.pis_cofins } : {}),
        ...(t.iss !== undefined ? { iss: t.iss } : {}),
        ...(t.st !== undefined ? { st: t.st } : {}),
      }
    : undefined;
  return {
    part_number: item.part_number ?? null,
    manufacturer: item.manufacturer ?? null,
    unit: item.unit ?? null,
    category: item.category ?? null,
    specification: item.specification ?? null,
    confidence: item.confidence ?? null,
    tax_percent: item.tax_percent ?? null,
    taxes: ordenado && Object.keys(ordenado).length > 0 ? JSON.stringify(ordenado) : null,
    ibs_cbs: jsonDeCbsIbs(item.ibs_cbs),
  };
}

/** CRM-ENT2: os opcionais da raiz como colunas de `presales_proposal_provenance` (ausente = NULL). */
function camposOpcionaisDaRaiz(p: PropostaValidada): {
  tax_included: boolean | null;
  delivery_days: number | null;
  commercial_assumptions: string | null;
  exclusions: string | null;
  bom_source: string | null;
} {
  return {
    tax_included: p.tax_included ?? null,
    delivery_days: p.delivery_days ?? null,
    commercial_assumptions: p.commercial_assumptions ?? null,
    exclusions: p.exclusions ?? null,
    bom_source: p.bom_source ?? null,
  };
}

/**
 * CRM-Q3 (a): condição "da demanda deste par, ou legada (sem par gravado)". Par sem `pairId`
 * (nunca ocorre num par verificado) enxerga só o legado: falha fechada.
 */
function doParOuLegada(par: VerifiedPair, coluna: "presales_demands.pair_id") {
  return sql<boolean>`(${sql.ref(coluna)} is null or ${sql.ref(coluna)} = ${par.pairId ?? null})`;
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
    @Inject(EnrichmentService) private readonly enriquecimentoDaEmpresa: EnrichmentService,
    @Inject(EventEmitter2) private readonly eventos: EventEmitter2,
    @Inject(OpportunityMessagingService) private readonly mensageria: OpportunityMessagingService,
  ) {}

  /**
   * F12 do doc 16 (doc 06 §6.5 do CMCRM manda SSE como padrão para status/notificação) — o sinal
   * que a aba PreSales da oportunidade escuta para atualizar ao vivo, sem polling.
   *
   * Fire-and-forget de propósito: um listener quebrado é um bug de UI, nunca pode derrubar uma
   * resposta HTTP que já foi decidida (o registro em banco já aconteceu e comitou antes daqui).
   * O payload carrega só os IDs — quem recebe refaz a leitura tenant-scoped de sempre, então este
   * canal nunca é a fonte de verdade de dado sensível (margem, proposta), só um "algo mudou, vá
   * conferir".
   */
  private notificarMudancaDaDemanda(
    demanda: Pick<DemandaResolvida, "organizationId" | "opportunityId" | "id">,
    motivo: "event" | "project" | "proposal" | "document",
  ): void {
    try {
      this.eventos.emit("presales.demand.updated", {
        organizationId: demanda.organizationId,
        opportunityId: demanda.opportunityId,
        demandId: demanda.id,
        reason: motivo,
      });
    } catch (err) {
      this.logger.warn(
        `cdc16 F12: falha ao emitir presales.demand.updated (${motivo}) para a demanda ${demanda.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * A demanda, e com ela a organização — resolvidas antes de existir tenant.
   *
   * Mesmo problema e mesma solução dos webhooks do Read.ai e do WhatsApp: `withScheduler` só para
   * a RESOLUÇÃO, lendo o mínimo, e toda escrita depois disso dentro de `withTenant`. A policy
   * `presales_demands_select_scheduler` da migration 0075 é o que torna esta leitura possível sem
   * um role com BYPASSRLS.
   */
  private async resolverDemanda(
    demandRef: string,
    par: VerifiedPair,
  ): Promise<DemandaResolvida | null> {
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
        // CRM-Q3 (a): a demanda é lida só pelo par que a carregou; sem par gravado (demanda
        // antiga) vale como antes.
        .where(doParOuLegada(par, "presales_demands.pair_id"))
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
    // CRM-Q3 (a): o par agora é lido — a demanda só é resolvida pelo par que a carregou.
    par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef, par);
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
    let propostaDescartada = false;
    try {
      resposta = await withTenant(this.db, tenant, async (trx) => {
        // CRM-DISC: descarte de versão já enviada é 409 e NÃO entra na timeline (nada aconteceu).
        const descarte =
          evento.event === "proposal_discarded"
            ? await this.prepararDescarte(trx, demanda, evento.details, chave)
            : null;
        if (descarte?.conflito) return descarte.conflito;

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
            details: evento.details ? JSON.stringify(evento.details) : null,
          })
          .returning("id")
          .executeTakeFirstOrThrow();

        // CRM-VIDEO2 (D4): o engenheiro que assumiu (ou recebeu o repasse) passa a ver a oportunidade.
        if (evento.event === "assigned" || evento.event === "reassigned") {
          await vincularPreVendasDaOportunidade(
            trx,
            demanda.opportunityId,
            evento.actor?.crm_user_id,
          );
        }

        const mudanca: Record<string, unknown> = {};
        if (aplicaTransicao && evento.event === "reassigned") {
          // Repasse não muda o ciclo (o PreSales nem toca `assignedAt`): só o responsável.
          // Gravar status/estado_at/assigned_at regrediria `in_analysis` e deformaria o tempo até assumir.
          mudanca.remote_assigned_to = evento.actor?.name ?? null;
        } else if (aplicaTransicao && alvo) {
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
        // CMCRM-REV-A: fora de ordem (reentrega), o prazo de um fato anterior não troca o de um
        // posterior já recebido. O `due_at` de cada evento fica na resposta idempotente dele.
        if (evento.due_at !== undefined) {
          const posterior = await sql`
            select 1 from presales_demand_events e
              join presales_inbound_idempotency i on i.organization_id = e.organization_id
                and i.scope = ${ESCOPO_EVENTO} and i.idempotency_key = e.idempotency_key
             where e.demand_id = ${demanda.id} and e.occurred_at > ${evento.occurred_at}
               and i.response::jsonb ->> 'due_at' is not null
             limit 1`.execute(trx);
          if (posterior.rows.length === 0) mudanca.remote_due_at = evento.due_at;
        }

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

        /*
         * A ETAPA da oportunidade, empurrada pelo MESMO evento (`ETAPA_DO_EVENTO`).
         *
         * Nunca RETROCEDE: compara `stage_order` do alvo contra o `stage_order` corrente, e só
         * move se o alvo estiver À FRENTE. É assim que um evento atrasado (`assigned` reentregue
         * depois de a oportunidade já ter avançado para Negociação por conta própria) não puxa o
         * funil do vendedor de volta — a mesma regra que já protege `remote_status`, aplicada ao
         * pipeline em vez de à demanda.
         *
         * Etapa alvo ausente no pipeline da oportunidade (pipeline customizado sem a chave) não é
         * erro: fica sem mover, e o evento continua registrado na timeline de qualquer jeito.
         */
        const etapaAlvo = ETAPA_DO_EVENTO[evento.event];
        if (etapaAlvo) {
          const oportunidade = await trx
            .selectFrom("opportunities")
            .innerJoin("stages", "stages.id", "opportunities.stage_id")
            .select([
              "opportunities.pipeline_id as pipelineId",
              "opportunities.stage_id as stageId",
              "stages.stage_order as stageOrder",
            ])
            .where("opportunities.id", "=", demanda.opportunityId)
            .$call(whereOpportunityNotDeleted)
            .executeTakeFirst();
          if (oportunidade) {
            const destino = await resolverEtapaPorChave(trx, oportunidade.pipelineId, etapaAlvo);
            if (destino && destino.stageOrder > oportunidade.stageOrder) {
              await trx
                .updateTable("opportunities")
                .set({ stage_id: destino.stageId })
                .where("id", "=", demanda.opportunityId)
                .execute();
              await trx
                .insertInto("opportunity_stage_history")
                .values({
                  organization_id: demanda.organizationId,
                  opportunity_id: demanda.opportunityId,
                  from_stage_id: oportunidade.stageId,
                  to_stage_id: destino.stageId,
                  // Sem usuário: quem move é o evento do PreSales, não uma pessoa logada aqui
                  // (mesma razão de `created_by_user_id: null` na proposta, D34).
                  changed_by_user_id: null,
                })
                .execute();
            }
          }
        }

        /*
         * F7 do doc 16 (D18) — o `cancellation_ack` FECHA o pedido de cancelamento deste lado.
         *
         * O evento existe no contrato desde a F3 e nunca tinha sido emitido por ninguém; agora
         * ele chega, e é a única confirmação de que o cancelamento aconteceu de verdade lá. Entre
         * a aprovação do líder (`sent_at`) e este instante pode haver dias: quem assumiu decide
         * quando parar, e é isso que `acknowledged_at` registra — sem ele, a tela do vendedor
         * diria "aprovado" para sempre, sem saber se o trabalho parou.
         *
         * `updateMany` por demanda, e não por id do pedido: quem manda o evento é o PreSales, que
         * não conhece o id do pedido daqui — e não precisa conhecer.
         */
        if (evento.event === "cancellation_ack") {
          await trx
            .updateTable("presales_demand_cancellations")
            .set({ acknowledged_at: evento.occurred_at })
            .where("demand_id", "=", demanda.id)
            .where("status", "=", "aprovado")
            .where("acknowledged_at", "is", null)
            .execute();
        }

        // `AVISO_DO_EVENTO` decide, e `is_milestone` só conta nos `se_marco`: a 2ª
        // `analysis_completed` chega com `is_milestone` false e por isso não cria notificação.
        if (deveAvisarNoSino(evento.event, evento.is_milestone)) {
          if (evento.event === "proposal_ready" || evento.event === "proposal_sent") {
            // CRM-ENT: o PreSales ENTREGA a proposta — o dono da oportunidade é quem recebe.
            const versao = Number(
              (evento.details as Record<string, unknown> | undefined)?.proposal_version,
            );
            await this.avisarEntregaDaProposta(
              trx,
              demanda,
              await this.corpoDaEntrega(trx, demanda, Number.isFinite(versao) ? versao : null),
            );
          } else {
            await this.avisarNoCrm(
              trx,
              demanda,
              evento.event,
              evento.reason ?? evento.note ?? null,
            );
          }
        }

        if (descarte?.alvo) {
          await descartarVersao(trx, this.trilha, {
            organizationId: demanda.organizationId,
            demandId: demanda.id,
            alvo: descarte.alvo,
            valeComoValor: (status) => VALOR_VALE.has(status as StatusDeProposta),
          });
          propostaDescartada = true;
        }

        const corpoResposta = {
          event_id: inserido.id,
          demand_ref: demanda.demandRef,
          applied: aplicaTransicao,
          remote_status:
            aplicaTransicao && alvo && evento.event !== "reassigned" ? alvo : demanda.remoteStatus,
          // CRM-DISC: `false` = versão inexistente ou já descartada (aceito e ignorado, 2xx).
          ...(descarte ? { discarded: propostaDescartada } : {}),
          ...(evento.due_at !== undefined ? { due_at: evento.due_at } : {}),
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

    // F12: o sinal de push sai também fora da transação, pelo mesmo motivo do e-mail logo abaixo
    // — a demanda já está gravada, e um canal de notificação não pode reabrir essa decisão.
    this.notificarMudancaDaDemanda(demanda, "event");
    // CRM-DISC: a aba Propostas, o BOM e o resumo mudaram; quem escuta recarrega pelo mesmo canal.
    if (propostaDescartada) this.notificarMudancaDaDemanda(demanda, "proposal");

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
   * CRM-DISC: decide, DENTRO da transação do evento e antes de gravá-lo, o que `proposal_discarded`
   * faz. Versão já enviada (`sent`/`accepted`/`expired`) → 409 concluído na idempotência; versão
   * inexistente ou já descartada → segue sem efeito (`alvo` nulo); rascunho → `alvo` a descartar.
   */
  private async prepararDescarte(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    details: Record<string, unknown> | undefined,
    chave: string,
  ): Promise<{ conflito?: RespostaDaPorta; alvo: VersaoDescartavel | null }> {
    const achada = await localizarVersaoDescartavel(
      trx,
      demanda.id,
      details as Parameters<typeof localizarVersaoDescartavel>[2],
    );
    if (!achada || achada.jaDescartada) return { alvo: null };
    if (!STATUS_JA_ENVIADOS.has(achada.presalesStatus)) return { alvo: achada };
    const conflito = erro(409, {
      error: "proposal_already_sent",
      message: `A versão ${achada.version} da proposta ${achada.presalesProposalId} já foi enviada (${achada.presalesStatus}); o descarte vale só para rascunho.`,
    });
    await concluirIdempotencia(
      trx,
      demanda.organizationId,
      ESCOPO_EVENTO,
      chave,
      conflito.status,
      conflito.corpo,
    );
    return { conflito, alvo: null };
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
    tituloProprio?: string,
  ): Promise<void> {
    const titulo = tituloProprio ?? tituloDoMarco(evento as never, demanda.opportunityName);
    const base = {
      organization_id: demanda.organizationId,
      kind: "presales_demand",
      title: titulo,
      body: detalhe,
      // CMPCP item 3 (decisão do dono, 12/12/2026): o aceite do cliente leva `?ganhar=1`, e a tela
      // abre o diálogo de ganho para o vendedor CONFIRMAR. Nada vira ganho sem o clique dele.
      route: rotaDoAvisoDoMarco(evento, demanda.opportunityId),
      source_table: "presales_demands",
      source_id: demanda.id,
    };

    // Quem recebe: 1) quem enviou, quando o CRM sabe; 2) sem remetente (demanda espelho do F3),
    // o DONO ATUAL da oportunidade, lido agora, na hora do evento (CRM-F3N / item 3: depois do
    // "Atribuir" o marco acende o sino de quem responde pela oportunidade, e não o de todo admin);
    // 3) só se ela ainda está sem dono, os administradores ativos da organização.
    const destino = demanda.sentByUserId ?? (await this.donoAtivoDaOportunidade(trx, demanda));
    if (destino) {
      const existe = await trx
        .selectFrom("users")
        .select("id")
        .where("id", "=", destino)
        .executeTakeFirst();
      if (existe) {
        await trx
          .insertInto("notifications")
          .values({ ...base, user_id: destino })
          .execute();
        return;
      }
    }

    await this.avisarAdmins(trx, base);
  }

  /**
   * O aviso da ENTREGA da proposta (CRM-ENT, regra do dono 07/12/2026: "o CMPCP entrega a proposta
   * no CMCRM com um aviso"). Destinatários: o dono ATUAL da oportunidade; quem enviou a demanda,
   * se for outra pessoa; os administradores ativos só quando a oportunidade está sem dono. Cada
   * destinatário recebe UM aviso por demanda, título e corpo (a versão vai no corpo), de modo que o
   * POST da proposta e o evento `proposal_ready`/`proposal_sent` da mesma versão não duplicam.
   */
  private async avisarEntregaDaProposta(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    corpo: string | null,
  ): Promise<void> {
    const dono = await this.donoAtivoDaOportunidade(trx, demanda);
    const destinos = new Set<string>();
    if (dono) destinos.add(dono);
    if (demanda.sentByUserId) {
      const remetente = await trx
        .selectFrom("users")
        .select("id")
        .where("id", "=", demanda.sentByUserId)
        .executeTakeFirst();
      if (remetente) destinos.add(remetente.id);
    }
    if (!dono) {
      const admins = await trx
        .selectFrom("users")
        .select("id")
        .where("role", "=", "org_admin")
        .where("status", "=", "ativo")
        .execute();
      for (const a of admins) destinos.add(a.id);
    }
    if (destinos.size === 0) return;

    const titulo = tituloDaPropostaEntregue(demanda.opportunityName);
    for (const userId of destinos) {
      let busca = trx
        .selectFrom("notifications")
        .select("id")
        .where("user_id", "=", userId)
        .where("source_table", "=", "presales_demands")
        .where("source_id", "=", demanda.id)
        .where("title", "=", titulo);
      busca = corpo === null ? busca.where("body", "is", null) : busca.where("body", "=", corpo);
      if (await busca.executeTakeFirst()) continue;
      await trx
        .insertInto("notifications")
        .values({
          organization_id: demanda.organizationId,
          user_id: userId,
          kind: "presales_demand",
          title: titulo,
          body: corpo,
          // O link leva à oportunidade, aba Propostas.
          route: `/app/opportunities/${demanda.opportunityId}?tab=propostas`,
          source_table: "presales_demands",
          source_id: demanda.id,
        })
        .execute();
    }
  }

  /** O corpo do aviso de entrega de uma versão (ou da mais recente) já gravada no CRM. */
  private async corpoDaEntrega(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    versaoPresales: number | null,
  ): Promise<string | null> {
    let consulta = trx
      .selectFrom("presales_proposal_provenance")
      .innerJoin("proposals", "proposals.id", "presales_proposal_provenance.proposal_id")
      .select([
        "presales_proposal_provenance.presales_version as versao",
        "presales_proposal_provenance.proposal_type as tipo",
        "proposals.currency as moeda",
        "proposals.total_value as total",
        sql<number>`(select count(*)::int from proposal_items i where i.proposal_id = proposals.id)`.as(
          "itens",
        ),
      ])
      .where("presales_proposal_provenance.demand_id", "=", demanda.id);
    if (versaoPresales !== null) {
      consulta = consulta.where(
        "presales_proposal_provenance.presales_version",
        "=",
        versaoPresales,
      );
    }
    const linha = await consulta
      .orderBy("presales_proposal_provenance.received_at", "desc")
      .executeTakeFirst();
    if (!linha) return versaoPresales === null ? null : `Versão ${versaoPresales}`;
    return corpoDaPropostaEntregue({
      versao: Number(linha.versao),
      moeda: linha.moeda,
      total: Number(linha.total),
      tipo: linha.tipo,
      semPreco: propostaSemPreco(linha.tipo, Number(linha.total), Number(linha.itens)),
    });
  }

  /** O dono atual da oportunidade, se existir e estiver ativo; senão `null`. */
  private async donoAtivoDaOportunidade(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
  ): Promise<string | null> {
    const linha = await trx
      .selectFrom("opportunities")
      .innerJoin("users", "users.id", "opportunities.owner_user_id")
      .select("users.id as id")
      .where("opportunities.id", "=", demanda.opportunityId)
      .where("users.status", "=", "ativo")
      .executeTakeFirst();
    return linha?.id ?? null;
  }

  /** Um aviso para cada administrador ATIVO da organização (o SELECT roda sob RLS do tenant). */
  private async avisarAdmins(
    trx: Transaction<Database>,
    base: {
      organization_id: string;
      kind: string;
      title: string;
      body: string | null;
      route: string;
      source_table: string;
      source_id: string;
    },
  ): Promise<void> {
    const admins = await trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .where("status", "=", "ativo")
      .execute();
    if (admins.length === 0) return;
    await trx
      .insertInto("notifications")
      .values(admins.map((a) => ({ ...base, user_id: a.id })))
      .execute();
  }

  // ─── PUT /demands/{ref}/project ──────────────────────────────────────────────────────────────

  async aplicarEstadoDoProjeto(
    par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef, par);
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
      const resposta = await withTenant(this.db, tenant, async (trx) => {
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
          // Quem não manda o instante não apaga o que já se sabia.
          ...(estado.changed_at ? { changed_at: estado.changed_at } : {}),
        };

        // Select-then-write explícito, como a 0074 e a `platform_installation_status` já fazem —
        // o `PUT` substitui o retrato por completo, então o caminho de atualização reescreve
        // TODAS as colunas, inclusive as que sumiram do corpo. Um `set` parcial deixaria um risco
        // técnico antigo sobrevivendo a um retrato que já não o menciona.
        const existente = await trx
          .selectFrom("presales_demand_project_state")
          .select(["id", "working_value", "changed_at", "status", "presales_project_id"])
          .where("demand_id", "=", demanda.id)
          .forUpdate()
          .executeTakeFirst();
        // Retrato de um fato anterior ao gravado: aceito (um erro pararia a fila) e nada muda.
        const anterior = existente?.changed_at as Date | null | undefined;
        // Instante gravado além da tolerância (relógio adiantado, antes do teto) não vale como fato
        // mais novo: senão tudo o que viesse depois seria descartado até aquele horário.
        if (
          anterior &&
          estado.changed_at &&
          Date.parse(estado.changed_at) < anterior.getTime() &&
          anterior.getTime() <= Date.now() + TOLERANCIA_DE_RELOGIO_MS
        ) {
          const atrasado: Record<string, unknown> = {
            demand_ref: demanda.demandRef,
            presales_project_id: existente!.presales_project_id,
            status: existente!.status,
            technical_risks: estado.technical_risks.length,
            working_value_recorded: false,
            working_value_applied: false,
            stale: true,
          };
          await concluirIdempotencia(
            trx,
            demanda.organizationId,
            ESCOPO_PROJETO,
            chave,
            200,
            atrasado,
          );
          return { status: 200, corpo: atrasado };
        }

        // CMCRM-REV-A: retrato atrasado não troca o valor em formação por um cálculo anterior.
        const gravado = existente?.working_value as { computed_at?: string } | null | undefined;
        const chegou = estado.working_value?.computed_at;
        if (gravado?.computed_at && chegou && chegou < gravado.computed_at) {
          valores.working_value = JSON.stringify(gravado);
        }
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

        // CRM-VIDEO2 (D4): o responsável do projeto, quando o CMPCP o identifica, é o Pré-vendas.
        await vincularPreVendasDaOportunidade(
          trx,
          demanda.opportunityId,
          estado.owner?.crm_user_id,
        );

        // O id do projeto no PreSales também vai para a demanda: é por ele que a F2 já mostrava
        // o vínculo, e mantê-lo em um lugar só faria a tela ter de juntar duas fontes.
        await trx
          .updateTable("presales_demands")
          .set({ remote_project_id: estado.presales_project_id })
          .where("id", "=", demanda.id)
          .execute();

        // R2-07: `working_value` é andamento da precificação, fica só no retrato do projeto
        // (gravado acima). O valor da oportunidade muda apenas com a proposta liberada.
        const corpoResposta: Record<string, unknown> = {
          demand_ref: demanda.demandRef,
          presales_project_id: estado.presales_project_id,
          status: estado.status,
          technical_risks: estado.technical_risks.length,
          working_value_recorded: Boolean(estado.working_value),
          working_value_applied: false,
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
      this.notificarMudancaDaDemanda(demanda, "project");
      return resposta;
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
    par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef, par);
    if (!demanda) return this.naoEncontrada();

    const validado = validarProposta(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    let proposta = validado.valor;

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
        // CMCRM-REV-A: duas entregas da mesma oportunidade ao mesmo tempo liam o mesmo retrato.
        await trx
          .selectFrom("opportunities")
          .select("id")
          .where("id", "=", demanda.opportunityId)
          .forUpdate()
          .execute();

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
            "proposals.status as crm_status",
            "proposals.currency as crm_currency",
            "presales_proposal_provenance.document_size_bytes as document_size_bytes",
            "presales_proposal_provenance.document_storage_key as document_storage_key",
            "presales_proposal_provenance.changed_at as changed_at",
          ])
          .where("presales_proposal_provenance.demand_id", "=", demanda.id)
          .where(
            "presales_proposal_provenance.presales_proposal_id",
            "=",
            proposta.presales_proposal_id,
          )
          .where("presales_proposal_provenance.presales_version", "=", proposta.version)
          .executeTakeFirst();

        // Com o instante do fato dos dois lados, ele manda; sem, vale a ordem dos estados.
        const gravadoEm = jaExiste?.changed_at as Date | null | undefined;
        const distancia =
          gravadoEm && proposta.changed_at
            ? Date.parse(proposta.changed_at) - gravadoEm.getTime()
            : 0;
        const rebaixa =
          !!jaExiste &&
          ORDEM_DO_ESTADO[proposta.status] <
            ORDEM_DO_ESTADO[jaExiste.presales_status as StatusDeProposta];
        // Aceite não vira vencida, venha quando vier.
        const desfazAceite =
          jaExiste?.presales_status === "accepted" && proposta.status === "expired";

        if (
          jaExiste &&
          (distancia < 0 ||
            (distancia === 0 && rebaixa) ||
            desfazAceite ||
            (await this.corpoJaAceito(trx, demanda.organizationId, hash, jaExiste.proposal_id)))
        ) {
          // Atrasada ou repetida: 201 (um erro pararia a fila do CMPCP) e nada muda.
          if (proposta.document?.sha256 && proposta.document.sha256 !== jaExiste.document_sha256) {
            await this.anotarDocumentoAtrasado(
              trx,
              demanda.organizationId,
              jaExiste,
              proposta.document,
            );
          }
          const atrasada: RespostaDaPorta = {
            status: 201,
            corpo: {
              crm_proposal_id: jaExiste.proposal_id,
              version: jaExiste.presales_version,
              items_matched: jaExiste.items_matched,
              items_unmatched: jaExiste.items_unmatched,
              status_updated: false,
              stale: true,
            },
          };
          await concluirIdempotencia(
            trx,
            demanda.organizationId,
            ESCOPO_PROPOSTA,
            chave,
            201,
            atrasada.corpo,
          );
          return atrasada;
        }

        // A mesma cadeia: pelo identificador, quando vem; senão (e no que foi gravado sem ele), o tipo.
        const cadeia = proposta.proposal_chain_id ?? null;
        const tipo = proposta.proposal_type ?? null;
        const daCadeia = cadeia
          ? sql<boolean>`(ppp.chain_id = ${cadeia} or (ppp.chain_id is null and ppp.proposal_type is not distinct from ${tipo}))`
          : sql<boolean>`ppp.proposal_type is not distinct from ${tipo}`;

        // Versões maiores da mesma cadeia (demanda + tipo) já registradas: mandam no vigente.
        const superiores = await trx
          .selectFrom("presales_proposal_provenance as ppp")
          .innerJoin("proposals", "proposals.id", "ppp.proposal_id")
          .select([
            "proposals.id as id",
            "proposals.version as crmVersion",
            "proposals.total_value as total",
            "ppp.presales_status as estado",
            sql<number>`(select count(*)::int from proposal_items i where i.proposal_id = proposals.id)`.as(
              "itens",
            ),
          ])
          .where("ppp.demand_id", "=", demanda.id)
          .where("ppp.presales_version", ">", proposta.version)
          .where(daCadeia)
          .where("proposals.presales_discarded_at", "is", null)
          .orderBy("ppp.presales_version")
          .execute();
        // Outra cadeia com fato mais novo: o vigente é dela, qualquer que seja a ordem de chegada.
        const maisNovas = proposta.changed_at
          ? await trx
              .selectFrom("presales_proposal_provenance as ppp")
              .innerJoin("proposals", "proposals.id", "ppp.proposal_id")
              .select([
                "proposals.total_value as total",
                "ppp.presales_status as estado",
                "ppp.proposal_type as tipo",
                sql<number>`(select count(*)::int from proposal_items i where i.proposal_id = proposals.id)`.as(
                  "itens",
                ),
              ])
              .where("ppp.demand_id", "=", demanda.id)
              .where(sql<boolean>`not ${daCadeia}`)
              .where(sql<boolean>`ppp.changed_at > ${proposta.changed_at}::timestamptz`)
              .where(
                sql<boolean>`ppp.changed_at <= ${new Date(Date.now() + TOLERANCIA_DE_RELOGIO_MS).toISOString()}::timestamptz`,
              )
              .where("proposals.presales_discarded_at", "is", null)
              .execute()
          : [];
        const haSuperior = superiores.length > 0;
        const resumoEDeOutra = haSuperior || maisNovas.length > 0;
        const superiorQueVale = [
          ...superiores.map((s) => ({ ...s, tipo: proposta.proposal_type })),
          ...maisNovas,
        ].some(
          (s) =>
            VALOR_VALE.has(s.estado as StatusDeProposta) &&
            !propostaSemPreco(s.tipo, Number(s.total), s.itens),
        );

        if (jaExiste) {
          if (proposta.changed_at || cadeia) {
            await trx
              .updateTable("presales_proposal_provenance")
              .set({
                ...(proposta.changed_at ? { changed_at: proposta.changed_at } : {}),
                ...(cadeia ? { chain_id: cadeia } : {}),
              } as never)
              .where("id", "=", jaExiste.id)
              .execute();
          }
          // CRM-FINAL3: sem `currency` no envelope, vale a moeda já gravada (e não BRL).
          if (proposta.currency_ausente)
            proposta = { ...proposta, currency: jaExiste.crm_currency };

          /*
           * CRM-FINAL3 (dono, 07/12/2026: "abas atualizadas (BOM, preço)"): o Pre-Sales manda o
           * envelope da MESMA versão a cada mudança de estado (rascunho → em aprovação → aprovada),
           * e o que ele muda na versão (valor, moeda, itens, documento) tem de aparecer no CRM.
           * Enquanto o CRM NÃO enviou a proposta ao cliente, o conteúdo novo substitui o gravado
           * (os gatilhos de `proposals`/`proposal_items` guardam o que havia). Depois de enviada,
           * a mesma versão com conteúdo diferente segue 409 (CRM-DISC).
           */
          const diferencas = await this.diferencasDoConteudo(trx, jaExiste.proposal_id, proposta);
          const documentoNovo =
            !!proposta.document?.sha256 && proposta.document.sha256 !== jaExiste.document_sha256;
          const jaEnviada = ENVIADA_AO_CLIENTE.has(jaExiste.crm_status);
          if ((diferencas.length > 0 || documentoNovo) && jaEnviada) {
            const conflito = erro(409, {
              error: "proposal_version_conflict",
              message: `A versão ${proposta.version} desta proposta já foi enviada ao cliente e não aceita conteúdo diferente; registre uma nova versão.`,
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
          const conteudoAtualizado: string[] = [];
          if (diferencas.length === 0)
            await sql`update proposals set
                net_total_value = coalesce(net_total_value, ${proposta.net_total_value ?? null}::numeric),
                cbs_value = coalesce(cbs_value, ${proposta.cbs ?? null}::numeric),
                ibs_value = coalesce(ibs_value, ${proposta.ibs ?? null}::numeric),
                ibs_cbs = coalesce(ibs_cbs, ${jsonDeCbsIbs(proposta.ibs_cbs)}::jsonb)
              where id = ${jaExiste.proposal_id}
                and (net_total_value is null and ${proposta.net_total_value ?? null}::numeric is not null
                  or cbs_value is null and ${proposta.cbs ?? null}::numeric is not null
                  or ibs_value is null and ${proposta.ibs ?? null}::numeric is not null
                  or ibs_cbs is null and ${jsonDeCbsIbs(proposta.ibs_cbs)}::jsonb is not null)`.execute(
              trx,
            );
          const valorMudou = diferencas.includes("total_value") || diferencas.includes("currency");
          if (diferencas.length > 0) {
            await this.substituirConteudoDaVersao(
              trx,
              demanda,
              jaExiste.proposal_id,
              jaExiste.id,
              proposta,
              diferencas,
            );
            conteudoAtualizado.push(...diferencas);
          }
          if (documentoNovo) {
            await this.substituirDocumentoDaVersao(
              trx,
              demanda.organizationId,
              jaExiste,
              proposta.document!,
            );
            conteudoAtualizado.push("document");
          }

          // CRM-ENT: validade, condições, tipo, link e desconto por item podem mudar na MESMA versão
          // sem mexer em valor/itens; antes eram descartados em silêncio.
          const camposAtualizados = [
            ...conteudoAtualizado,
            ...(await this.atualizarCamposDaReentrega(
              trx,
              jaExiste.proposal_id,
              jaExiste.id,
              proposta,
            )),
          ];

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
           * a declaração de documento. O valor e os itens só mudam pelo ramo CRM-FINAL3 acima
           * (e depois de enviada a proposta, mudar é 409).
           */
          const estadoNovo = jaExiste.presales_status !== proposta.status;
          if (estadoNovo) {
            await trx
              .updateTable("proposals")
              .set({
                status: STATUS_NO_CRM[proposta.status],
                // Vencida ou aceita que chega antes da enviada também foi ao cliente.
                sent_at:
                  jaExiste.sent_at_atual ??
                  (VALOR_VALE.has(proposta.status) ? new Date().toISOString() : null),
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
            ((estadoNovo && !VALOR_VALE.has(jaExiste.presales_status as StatusDeProposta)) ||
              valorMudou) &&
            !superiorQueVale &&
            VALOR_VALE.has(proposta.status) &&
            carregaPreco(proposta);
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

          if ((estadoNovo || valorMudou) && !resumoEDeOutra) {
            await trx
              .updateTable("opportunities")
              .set({
                latest_proposal_summary: buildPresalesProposalSummary(
                  jaExiste.presales_version,
                  STATUS_NO_CRM[proposta.status],
                  proposta.currency,
                  proposta.total_value,
                  proposta.proposal_type,
                  !carregaPreco(proposta),
                ),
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
              ...(camposAtualizados.length > 0 ? { fields_updated: camposAtualizados } : {}),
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
        let versaoNoCrm = Number(contagem.count) + 1;
        // Versão antiga chegando depois da nova entra ANTES dela: a lista, o BOM e o descarte leem
        // "a mais recente" por `created_at` e `version`, que não podem seguir a ordem de chegada.
        let criadaEm: string | null = null;
        if (haSuperior) {
          const primeira = await trx
            .selectFrom("proposals")
            .select(sql<string>`(min(created_at) - interval '1 millisecond')::text`.as("antes"))
            .where(
              "id",
              "in",
              superiores.map((s) => s.id),
            )
            .executeTakeFirstOrThrow();
          criadaEm = primeira.antes;
          const lugares = [
            ...superiores.map((s) => s.crmVersion).sort((a, b) => a - b),
            versaoNoCrm,
          ];
          for (let i = superiores.length - 1; i >= 0; i--) {
            await trx
              .updateTable("proposals")
              .set({ version: lugares[i + 1]! })
              .where("id", "=", superiores[i]!.id)
              .execute();
          }
          versaoNoCrm = lugares[0]!;
        }

        const criada = await trx
          .insertInto("proposals")
          .values({
            organization_id: demanda.organizationId,
            opportunity_id: demanda.opportunityId,
            version: versaoNoCrm,
            status: STATUS_NO_CRM[proposta.status],
            currency: proposta.currency,
            total_value: proposta.total_value,
            net_total_value: proposta.net_total_value ?? null,
            cbs_value: proposta.cbs ?? null,
            ibs_value: proposta.ibs ?? null,
            ibs_cbs: jsonDeCbsIbs(proposta.ibs_cbs),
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
            sent_at: VALOR_VALE.has(proposta.status) ? new Date().toISOString() : null,
            origin: "presales",
            ...(criadaEm ? { created_at: criadaEm } : {}),
          } as never)
          .returning("id")
          .executeTakeFirstOrThrow();

        const { casados, soltos, produtoIds } = await this.gravarItens(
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
            changed_at: proposta.changed_at ?? null,
            chain_id: cadeia,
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
            // CRM-ENT2: opcionais da raiz; ausente = NULL (nunca zero).
            ...camposOpcionaisDaRaiz(proposta),
          } as never)
          .execute();

        // CRM-ENT (item 6a): os itens do RASCUNHO do vendedor que a proposta cobre (mesmo produto)
        // deixam de ser "Rascunho" e passam a "Virou Proposta vN" (`promoted_proposal_id`).
        if (produtoIds.length > 0) {
          await trx
            .updateTable("opportunity_products")
            .set({
              promoted_proposal_id: criada.id,
              promoted_at: new Date().toISOString(),
            } as never)
            .where("opportunity_id", "=", demanda.opportunityId)
            // A versão antiga que chega depois retoma os itens que a nova tinha marcado.
            .where((eb) =>
              eb.or([
                eb("promoted_proposal_id", "is", null),
                ...superiores.map((s) => eb("promoted_proposal_id", "=", s.id)),
              ]),
            )
            .where("product_id", "in", produtoIds)
            .execute();
        }

        // O valor da proposta SOBRESCREVE o da oportunidade (D21), e é aqui que a trilha ganha a
        // origem `proposal`. Um rascunho não sobrescreve nada: uma proposta em elaboração do outro
        // lado não é um compromisso de preço, e deixar um rascunho mexer no pipeline do vendedor
        // faria o funil dançar a cada salvamento lá.
        const valorVale =
          !superiorQueVale && VALOR_VALE.has(proposta.status) && carregaPreco(proposta);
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

        // O resumo que a oportunidade mostra sem abrir a aba. Mesmo formatador que
        // `ProposalsService` usa, para as duas espécies de proposta lerem igual.
        if (!resumoEDeOutra) {
          await trx
            .updateTable("opportunities")
            .set({
              latest_proposal_summary: buildPresalesProposalSummary(
                proposta.version,
                STATUS_NO_CRM[proposta.status],
                proposta.currency,
                proposta.total_value,
                proposta.proposal_type,
                !carregaPreco(proposta),
              ),
            })
            .where("id", "=", demanda.opportunityId)
            .execute();
        }

        // CRM-ENT: a proposta que chega é uma ENTREGA do PreSales. Quem recebe o aviso é o dono da
        // oportunidade (e quem enviou a demanda, se for outra pessoa); administradores só quando
        // ela está sem dono. Sai UMA vez por destinatário, demanda e versão (CRM-I / ACH-E-06).
        await this.avisarEntregaDaProposta(
          trx,
          demanda,
          corpoDaPropostaEntregue({
            versao: proposta.version,
            moeda: proposta.currency,
            total: proposta.total_value,
            tipo: proposta.proposal_type,
            semPreco: !carregaPreco(proposta),
          }),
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
      this.notificarMudancaDaDemanda(demanda, "proposal");
      // O e-mail de "proposta pronta" é do evento `proposal_ready` (marco forte), não da chegada.
    }

    return resposta;
  }

  // ─── POST /demands/{ref}/messages (contrato de mensagens v1) ─────────────────────────────────

  private validarMensagem(
    demandRef: string,
    idempotencyKey: string,
    corpo: unknown,
  ):
    | {
        ok: true;
        valor: {
          messageId: string;
          opportunityId: string | null;
          body: string;
          authorId: string;
          actorName: string;
        };
      }
    | { ok: false; erro: ErroDoContrato } {
    const invalido = (details: string[]) => ({
      ok: false as const,
      erro: { error: "invalid_payload", message: "Mensagem inválida.", details },
    });
    if (typeof corpo !== "object" || corpo === null || Array.isArray(corpo)) {
      return invalido(["o corpo deve ser um objeto JSON"]);
    }
    const c = corpo as Record<string, unknown>;
    if (c.schema_version !== 1) {
      return {
        ok: false,
        erro: { error: "unsupported_version", message: "Só a versão 1 do contrato é aceita." },
      };
    }
    const erros: string[] = [];
    const curto = (v: unknown) =>
      typeof v === "string" && v.trim() && v.trim().length <= 200 ? v.trim() : "";
    if (!ehUuid(c.message_id) || c.message_id.toLowerCase() !== idempotencyKey.toLowerCase()) {
      erros.push("message_id deve ser um UUID igual ao Idempotency-Key");
    }
    if (c.demand_ref !== demandRef) erros.push("demand_ref deve ser o do caminho");
    const body = typeof c.body === "string" ? c.body.trim() : "";
    if (!body || body.length > TEXTO_MAXIMO) erros.push("body deve ter de 1 a 4000 caracteres");
    const actor = (c.actor ?? {}) as Record<string, unknown>;
    const actorName = curto(actor.name);
    const authorId = curto(actor.presales_user_id);
    if (!actorName) erros.push("actor.name é obrigatório");
    if (!authorId) erros.push("actor.presales_user_id é obrigatório");
    if (erros.length > 0) return invalido(erros);
    return {
      ok: true,
      valor: {
        messageId: (c.message_id as string).toLowerCase(),
        opportunityId: typeof c.crm_opportunity_id === "string" ? c.crm_opportunity_id : null,
        body,
        authorId,
        actorName,
      },
    };
  }

  /**
   * A mensagem CMPCP→CMCRM. Quem autoriza é o par e a demanda dele; o nome é só exibição. A
   * identidade da mensagem é única no banco por demanda, e a gravação e o aviso vão na mesma
   * transação: repetir a entrega não duplica texto, aviso nem estado.
   */
  async registrarMensagem(
    par: VerifiedPair,
    demandRef: string,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const demanda = await this.resolverDemanda(demandRef, par);
    if (!demanda) return this.naoEncontrada();

    const validado = this.validarMensagem(demandRef, chave, corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const mensagem = validado.valor;
    if (mensagem.opportunityId && mensagem.opportunityId !== demanda.opportunityId) {
      return erro(422, {
        error: "invalid_payload",
        message: "Mensagem inválida.",
        details: ["crm_opportunity_id não é a oportunidade desta demanda"],
      });
    }

    const gravada = await withTenant(
      this.db,
      { organizationId: demanda.organizationId },
      async (trx) => {
        const r = await this.mensageria.recordFromPresales(trx, {
          organizationId: demanda.organizationId,
          opportunityId: demanda.opportunityId,
          demandId: demanda.id,
          messageId: mensagem.messageId,
          authorId: mensagem.authorId,
          senderDisplayName: mensagem.actorName,
          body: mensagem.body,
        });
        if (r.estado === "criada") await this.avisarMensagem(trx, demanda, r.id);
        return r;
      },
    );
    if (gravada.estado === "conflito") {
      return erro(409, {
        error: "message_conflict",
        message: "This message_id was already used with different content.",
      });
    }
    if (gravada.estado === "criada") {
      this.mensageria.notifyMessageCreated(demanda.organizationId, demanda.opportunityId);
    }
    return {
      status: 201,
      corpo: {
        schema_version: 1,
        message_id: mensagem.messageId,
        receipt_id: gravada.id,
        received_at: gravada.recebidaEm,
      },
    };
  }

  /**
   * R10, seção 13. Um pedido por (empresa, origem, pessoa), único no banco; repetir devolve o
   * recibo original sem segundo aviso nem reabrir decisão. Nada é trocado aqui.
   */
  async registrarEsquecimento(
    par: VerifiedPair,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    if ((idempotencyKey || "").trim().length < 8) return this.chaveAusente();
    const c = (
      typeof corpo === "object" && corpo !== null && !Array.isArray(corpo) ? corpo : {}
    ) as Record<string, unknown>;
    if (c.schema_version !== 1) {
      return erro(422, {
        error: "unsupported_version",
        message: "Só a versão 1 do aviso é aceita.",
      });
    }
    const userId =
      typeof c.user_id === "string" && /^[A-Za-z0-9_.:-]{1,200}$/.test(c.user_id) ? c.user_id : "";
    const erasedAt = typeof c.erased_at === "string" ? new Date(c.erased_at) : null;
    const sobra = Object.keys(c).some(
      (k) => !["schema_version", "user_id", "erased_at"].includes(k),
    );
    if (!userId || !erasedAt || Number.isNaN(erasedAt.getTime()) || sobra) {
      return erro(422, {
        error: "invalid_payload",
        message: "O aviso leva só schema_version, user_id (identificador) e erased_at (ISO 8601).",
      });
    }

    // As empresas que este par já exerceu; sem nenhuma, todas: o pedido não pode se perder.
    let empresas: Array<{ id: string }> = await this.organizacoesElegiveis(par);
    if (empresas.length === 0) {
      empresas = await withScheduler(this.db, (trx) =>
        trx.selectFrom("organizations").select("id").execute(),
      );
    }
    const recibos: Array<{ id: string; recebidoEm: Date }> = [];
    for (const { id: organizationId } of empresas) {
      recibos.push(
        await withTenant(this.db, { organizationId }, (trx) =>
          this.gravarPedidoDeEsquecimento(trx, organizationId, par, userId, erasedAt),
        ),
      );
    }
    recibos.sort((a, b) => +a.recebidoEm - +b.recebidoEm || a.id.localeCompare(b.id));
    const primeiro = recibos[0];
    if (!primeiro) {
      return erro(409, {
        error: "idempotency_in_progress",
        message: "This installation has no organization yet; send again later.",
      });
    }
    return {
      status: 201,
      corpo: {
        schema_version: 1,
        user_id: userId,
        receipt_id: primeiro.id,
        received_at: primeiro.recebidoEm.toISOString(),
      },
    };
  }

  private async gravarPedidoDeEsquecimento(
    trx: Transaction<Database>,
    organizationId: string,
    par: VerifiedPair,
    userId: string,
    erasedAt: Date,
  ): Promise<{ id: string; recebidoEm: Date }> {
    const novo = await trx
      .insertInto("pair_erasure_notices")
      .values({
        organization_id: organizationId,
        origin: "presales",
        user_id: userId,
        erased_at: erasedAt.toISOString(),
        pair_id: par.pairId ?? null,
      })
      .onConflict((oc) => oc.columns(["organization_id", "origin", "user_id"]).doNothing())
      .returning(["id", "created_at as recebidoEm"])
      .executeTakeFirst();
    if (!novo) {
      return trx
        .selectFrom("pair_erasure_notices")
        .select(["id", "created_at as recebidoEm"])
        .where("origin", "=", "presales")
        .where("user_id", "=", userId)
        .executeTakeFirstOrThrow();
    }
    await inserirEvento(
      trx,
      { organizationId },
      {
        action: "privacy.pair_erasure_received",
        entityTable: "pair_erasure_notices",
        entityId: novo.id,
        detalhes: { origem: "presales", pessoa: userId, eliminada_em: erasedAt.toISOString() },
      },
    );
    const quemCuida = await trx
      .selectFrom("users")
      .select("id")
      .where("status", "=", "ativo")
      .where("role", "=", "org_admin")
      .execute();
    for (const { id: userIdDoAdmin } of quemCuida) {
      await trx
        .insertInto("notifications")
        .values({
          organization_id: organizationId,
          user_id: userIdDoAdmin,
          kind: "privacy_request",
          title: "O pré-vendas pediu o esquecimento de uma pessoa",
          body: "Decida o que fazer com as mensagens dela. Nada foi alterado.",
          route: "/app/admin/data-retention?tab=titulares",
          source_table: "pair_erasure_notices",
          source_id: novo.id,
        })
        .execute();
    }
    return novo;
  }

  /** O CMPCP avisa que leram o que saiu daqui. Vale a primeira leitura. */
  async registrarLeitura(
    par: VerifiedPair,
    demandRef: string,
    messageId: string,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const demanda = await this.resolverDemanda(demandRef, par);
    if (!demanda) return this.naoEncontrada();
    const c = (corpo ?? {}) as { schema_version?: unknown; read_at?: unknown };
    if (c.schema_version !== 1) {
      return erro(422, {
        error: "unsupported_version",
        message: "Só a versão 1 do contrato é aceita.",
      });
    }
    const lidaEm = typeof c.read_at === "string" ? new Date(c.read_at) : null;
    if (!lidaEm || Number.isNaN(lidaEm.getTime())) {
      return erro(422, { error: "invalid_payload", message: "read_at inválido." });
    }
    const linha = ehUuid(messageId)
      ? await withTenant(this.db, { organizationId: demanda.organizationId }, (trx) =>
          trx
            .updateTable("opportunity_messages")
            .set({
              read_at: sql<string>`coalesce(read_at, ${lidaEm.toISOString()}::timestamptz)`,
              delivery_status: "entregue",
              delivery_error: null,
              delivered_at: sql<string>`coalesce(delivered_at, now())`,
            })
            .where("id", "=", messageId)
            .where("demand_id", "=", demanda.id)
            .where("sender_side", "=", "comercial")
            .where("delivery_status", "is not", null)
            .returning("read_at as lida")
            .executeTakeFirst(),
        )
      : undefined;
    if (!linha) {
      return erro(404, {
        error: "message_not_found",
        message: "No message with this id exists on this demand.",
      });
    }
    this.mensageria.notifyMessageCreated(demanda.organizationId, demanda.opportunityId);
    return {
      status: 200,
      corpo: { message_id: messageId, read_at: new Date(linha.lida as Date).toISOString() },
    };
  }

  /** Um aviso por mensagem, sem o texto: quem enviou a demanda, senão o dono, senão os admins. */
  private async avisarMensagem(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    mensagemId: string,
  ): Promise<void> {
    const base = {
      organization_id: demanda.organizationId,
      kind: "presales_demand",
      title: `Nova mensagem do pré-vendas em ${demanda.opportunityName}`,
      body: null,
      route: `/app/opportunities/${demanda.opportunityId}?tab=mensagens`,
      source_table: "opportunity_messages",
      source_id: mensagemId,
    };
    const destino = demanda.sentByUserId ?? (await this.donoAtivoDaOportunidade(trx, demanda));
    const existe = destino
      ? await trx.selectFrom("users").select("id").where("id", "=", destino).executeTakeFirst()
      : undefined;
    if (!existe) return this.avisarAdmins(trx, base);
    await trx
      .insertInto("notifications")
      .values({ ...base, user_id: existe.id })
      .execute();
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
  /** O mesmo corpo, byte a byte, já foi aceito para esta proposta (com outra chave)? */
  private async corpoJaAceito(
    trx: Transaction<Database>,
    organizationId: string,
    hash: string,
    proposalId: string,
  ): Promise<boolean> {
    const antes = await trx
      .selectFrom("presales_inbound_idempotency")
      .select("id")
      .where("organization_id", "=", organizationId)
      .where("scope", "=", ESCOPO_PROPOSTA)
      .where("request_hash", "=", hash)
      .where("state", "=", "concluida")
      .where("status_code", "=", 201)
      .where(sql<boolean>`response::jsonb ->> 'crm_proposal_id' = ${proposalId}`)
      .limit(1)
      .executeTakeFirst();
    return !!antes;
  }

  /**
   * O envelope atrasado declarou um documento que nunca foi o vigente. Fica no histórico, para o
   * `PUT .../document` dele responder 200 em vez de travar a fila do CMPCP com 422.
   */
  private async anotarDocumentoAtrasado(
    trx: Transaction<Database>,
    organizationId: string,
    atual: { id: string; document_sha256: string | null },
    atrasado: NonNullable<PropostaValidada["document"]>,
  ): Promise<void> {
    const ja = await trx
      .selectFrom("presales_proposal_document_history")
      .select("id")
      .where("provenance_id", "=", atual.id)
      .where("document_sha256", "=", atrasado.sha256)
      .executeTakeFirst();
    if (ja) return;
    await trx
      .insertInto("presales_proposal_document_history")
      .values({
        organization_id: organizationId,
        provenance_id: atual.id,
        document_filename: atrasado.filename,
        document_mime_type: atrasado.mime_type,
        document_size_bytes: atrasado.size_bytes ?? null,
        document_sha256: atrasado.sha256,
        document_storage_key: null,
        replaced_by_sha256: atual.document_sha256 ?? atrasado.sha256,
      } as never)
      .execute();
  }

  private async gravarItens(
    trx: Transaction<Database>,
    organizationId: string,
    proposalId: string,
    itens: ItemDeProposta[],
  ): Promise<{ casados: number; soltos: number; produtoIds: string[] }> {
    if (itens.length === 0) return { casados: 0, soltos: 0, produtoIds: [] };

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
        // CRM-ENT2: opcionais do item; ausente = NULL (nunca zero).
        ...camposOpcionaisDoItem(item),
      };
    });

    await trx
      .insertInto("proposal_items")
      .values(linhas as never)
      .execute();
    return { casados, soltos, produtoIds: [...new Set(catalogo.values())] };
  }

  /**
   * CRM-ENT (item 6b): a reentrega da MESMA versão (mesmo valor, moeda e itens) com validade,
   * condições de pagamento/entrega, tipo, link ou desconto por item diferentes ATUALIZA esses
   * campos. O registro fica no `audit_log` (gatilhos de `proposals` e `proposal_items`) e na
   * resposta (`fields_updated`). Devolve os nomes dos campos que mudaram.
   */
  private async atualizarCamposDaReentrega(
    trx: Transaction<Database>,
    proposalId: string,
    provenanceId: string,
    proposta: PropostaValidada,
  ): Promise<string[]> {
    const atual = await trx
      .selectFrom("proposals")
      .select([
        sql<string | null>`to_char(valid_until, 'YYYY-MM-DD')`.as("validUntil"),
        "conditions",
      ])
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    const origem = await trx
      .selectFrom("presales_proposal_provenance")
      .select([
        "payment_terms",
        "delivery_terms",
        "link",
        "proposal_type",
        "tax_included",
        "delivery_days",
        "commercial_assumptions",
        "exclusions",
        "bom_source",
      ])
      .where("id", "=", provenanceId)
      .executeTakeFirstOrThrow();

    const mudou: string[] = [];
    const validade = proposta.valid_until ?? null;
    const condicoes = montarCondicoes(proposta) ?? null;
    if (atual.validUntil !== validade) mudou.push("valid_until");
    if ((atual.conditions ?? null) !== condicoes) mudou.push("conditions");
    if ((origem.payment_terms ?? null) !== (proposta.payment_terms ?? null)) {
      mudou.push("payment_terms");
    }
    if ((origem.delivery_terms ?? null) !== (proposta.delivery_terms ?? null)) {
      mudou.push("delivery_terms");
    }
    if ((origem.link ?? null) !== (proposta.link ?? null)) mudou.push("link");
    if ((origem.proposal_type ?? null) !== (proposta.proposal_type ?? null)) {
      mudou.push("proposal_type");
    }
    // CRM-ENT2: os opcionais da raiz também atualizam na mesma versão.
    const novosDaRaiz = camposOpcionaisDaRaiz(proposta);
    for (const campo of Object.keys(novosDaRaiz) as Array<keyof typeof novosDaRaiz>) {
      if ((origem[campo] ?? null) !== novosDaRaiz[campo]) mudou.push(campo);
    }

    // O desconto por item: casa cada item recebido com o gravado pela mesma impressão que
    // `mesmosItens` usa (descrição, quantidade, preço, total, código).
    const gravados = await trx
      .selectFrom("proposal_items")
      .select([
        "id",
        "description",
        "quantity",
        "unit_price",
        "line_total",
        "external_code",
        "discount_percent",
        "part_number",
        "manufacturer",
        "unit",
        "category",
        "specification",
        "confidence",
        "tax_percent",
        "taxes",
        "ibs_cbs",
      ])
      .where("proposal_id", "=", proposalId)
      .orderBy("created_at")
      .execute();
    const porChave = new Map<string, typeof gravados>();
    for (const g of gravados) {
      const k = chaveDoItem(
        g.description,
        Number(g.quantity),
        Number(g.unit_price),
        Number(g.line_total),
        g.external_code,
      );
      porChave.set(k, [...(porChave.get(k) ?? []), g]);
    }
    let descontoMudou = false;
    let detalheMudou = false;
    for (const item of proposta.items) {
      const fila = porChave.get(
        chaveDoItem(
          item.description,
          item.quantity,
          item.unit_price,
          item.line_total,
          item.code ?? null,
        ),
      );
      const alvo = fila?.shift();
      if (!alvo) continue;
      // CRM-ENT2: part number, fabricante, unidade, disciplina, especificação, confiança e impostos.
      // LOTE24: reentrega sem CBS e IBS (CMPCP antigo) não apaga o que já veio.
      const gravado = (alvo.ibs_cbs as CbsIbs | null) ?? undefined;
      const novos = camposOpcionaisDoItem({ ...item, ibs_cbs: item.ibs_cbs ?? gravado });
      const atuais = camposOpcionaisDoItem({
        part_number: alvo.part_number ?? undefined,
        manufacturer: alvo.manufacturer ?? undefined,
        unit: alvo.unit ?? undefined,
        category: alvo.category ?? undefined,
        specification: alvo.specification ?? undefined,
        confidence: alvo.confidence === null ? undefined : Number(alvo.confidence),
        tax_percent: alvo.tax_percent === null ? undefined : Number(alvo.tax_percent),
        taxes: (alvo.taxes as ImpostosDoItem | null) ?? undefined,
        ibs_cbs: gravado,
      });
      if (JSON.stringify(novos) !== JSON.stringify(atuais)) {
        detalheMudou = true;
        await trx
          .updateTable("proposal_items")
          .set(novos as never)
          .where("id", "=", alvo.id)
          .execute();
      }
      if (
        Math.round(Number(alvo.discount_percent) * 100) !== Math.round(item.discount_percent * 100)
      ) {
        descontoMudou = true;
        await trx
          .updateTable("proposal_items")
          .set({ discount_percent: item.discount_percent } as never)
          .where("id", "=", alvo.id)
          .execute();
      }
    }
    if (descontoMudou) mudou.push("item_discount");
    if (detalheMudou) mudou.push("item_details");

    if (mudou.length === 0) return mudou;

    await trx
      .updateTable("proposals")
      .set({
        valid_until: validade,
        conditions: condicoes,
        updated_at: new Date().toISOString(),
      } as never)
      .where("id", "=", proposalId)
      .execute();
    await trx
      .updateTable("presales_proposal_provenance")
      .set({
        payment_terms: proposta.payment_terms ?? null,
        delivery_terms: proposta.delivery_terms ?? null,
        link: proposta.link ?? null,
        proposal_type: proposta.proposal_type ?? null,
        ...novosDaRaiz,
      } as never)
      .where("id", "=", provenanceId)
      .execute();
    return mudou;
  }

  /**
   * CRM-FINAL3: o que, entre valor total, moeda e lista de itens, difere do gravado
   * (`total_value`, `currency`, `items`). Vazio = a mesma proposta.
   */
  private async diferencasDoConteudo(
    trx: Transaction<Database>,
    proposalId: string,
    proposta: PropostaValidada,
  ): Promise<string[]> {
    const atual = await trx
      .selectFrom("proposals")
      .select(["total_value", "currency", "net_total_value", "cbs_value", "ibs_value", "ibs_cbs"])
      .where("id", "=", proposalId)
      .executeTakeFirst();
    if (!atual) return ["items"];
    const dif: string[] = [];
    if (Math.round(Number(atual.total_value) * 100) !== Math.round(proposta.total_value * 100)) {
      dif.push("total_value");
    }
    if (atual.currency !== proposta.currency) dif.push("currency");
    // Valor que ainda não tínhamos só completa a versão; o que muda um valor gravado é diferença.
    const tributos = [
      [atual.net_total_value, proposta.net_total_value],
      [atual.cbs_value, proposta.cbs],
      [atual.ibs_value, proposta.ibs],
    ] as const;
    if (
      tributos.some(([a, b]) => a !== null && b !== undefined && Number(a) !== b) ||
      (atual.ibs_cbs !== null &&
        proposta.ibs_cbs !== undefined &&
        jsonDeCbsIbs(atual.ibs_cbs as unknown as CbsIbs) !== jsonDeCbsIbs(proposta.ibs_cbs)) ||
      (await this.mudouCbsIbsDeLinha(trx, proposalId, proposta))
    )
      dif.push("taxes");
    if (!(await this.mesmosItens(trx, proposalId, proposta))) dif.push("items");
    return dif;
  }

  /**
   * LOTE24: alguma linha que já tinha CBS e IBS veio com outro valor ou marca? Linha sem o valor
   * gravado só é completada. Itens iguais contam um a um.
   */
  private async mudouCbsIbsDeLinha(
    trx: Transaction<Database>,
    proposalId: string,
    proposta: PropostaValidada,
  ): Promise<boolean> {
    const gravadas = await trx
      .selectFrom("proposal_items")
      .select(["description", "quantity", "unit_price", "line_total", "external_code", "ibs_cbs"])
      .where("proposal_id", "=", proposalId)
      .where("ibs_cbs", "is not", null)
      .execute();
    if (!gravadas.length) return false;
    const recebidas = new Map<string, string[]>();
    for (const i of proposta.items) {
      const k = chaveDoItem(i.description, i.quantity, i.unit_price, i.line_total, i.code ?? null);
      const json = jsonDeCbsIbs(i.ibs_cbs);
      if (json) recebidas.set(k, [...(recebidas.get(k) ?? []), json]);
    }
    // Reentrega sem o campo em linha nenhuma é o CMPCP antigo: não muda nada.
    if (!recebidas.size) return false;
    for (const g of gravadas) {
      const fila = recebidas.get(
        chaveDoItem(
          g.description,
          Number(g.quantity),
          Number(g.unit_price),
          Number(g.line_total),
          g.external_code,
        ),
      );
      const json = jsonDeCbsIbs(g.ibs_cbs as unknown as CbsIbs);
      const posicao = fila?.indexOf(json!) ?? -1;
      if (posicao < 0) return true;
      fila!.splice(posicao, 1);
    }
    return false;
  }

  /**
   * CRM-FINAL3: grava o conteúdo novo da MESMA versão (valor, moeda, itens). Itens trocados saem
   * por DELETE + INSERT — o `audit_log` guarda cada linha antiga (gatilho de `proposal_items`).
   */
  private async substituirConteudoDaVersao(
    trx: Transaction<Database>,
    demanda: DemandaResolvida,
    proposalId: string,
    provenanceId: string,
    proposta: PropostaValidada,
    diferencas: string[],
  ): Promise<void> {
    await trx
      .updateTable("proposals")
      .set({
        total_value: proposta.total_value,
        currency: proposta.currency,
        net_total_value: proposta.net_total_value ?? null,
        cbs_value: proposta.cbs ?? null,
        ibs_value: proposta.ibs ?? null,
        ibs_cbs: jsonDeCbsIbs(proposta.ibs_cbs),
        updated_at: new Date().toISOString(),
      } as never)
      .where("id", "=", proposalId)
      .execute();
    if (!diferencas.includes("items")) return;
    await trx.deleteFrom("proposal_items").where("proposal_id", "=", proposalId).execute();
    const { casados, soltos, produtoIds } = await this.gravarItens(
      trx,
      demanda.organizationId,
      proposalId,
      proposta.items,
    );
    await trx
      .updateTable("presales_proposal_provenance")
      .set({ items_matched: casados, items_unmatched: soltos } as never)
      .where("id", "=", provenanceId)
      .execute();
    if (produtoIds.length > 0) {
      await trx
        .updateTable("opportunity_products")
        .set({ promoted_proposal_id: proposalId, promoted_at: new Date().toISOString() } as never)
        .where("opportunity_id", "=", demanda.opportunityId)
        .where("promoted_proposal_id", "is", null)
        .where("product_id", "in", produtoIds)
        .execute();
    }
  }

  /**
   * CRM-FINAL3: o documento da MESMA versão com sha256 novo substitui o anterior. O anterior vai
   * para `presales_proposal_document_history` (sha, nome, tamanho, chave — o arquivo fica no
   * disco). O novo fica "declarado, ainda não subiu" até o `PUT .../document`.
   */
  private async substituirDocumentoDaVersao(
    trx: Transaction<Database>,
    organizationId: string,
    atual: {
      id: string;
      document_filename: string | null;
      document_mime_type: string | null;
      document_size_bytes: string | number | null;
      document_sha256: string | null;
      document_storage_key: string | null;
    },
    novo: NonNullable<PropostaValidada["document"]>,
  ): Promise<void> {
    if (atual.document_sha256) {
      await trx
        .insertInto("presales_proposal_document_history")
        .values({
          organization_id: organizationId,
          provenance_id: atual.id,
          document_filename: atual.document_filename,
          document_mime_type: atual.document_mime_type,
          document_size_bytes: atual.document_size_bytes,
          document_sha256: atual.document_sha256,
          document_storage_key: atual.document_storage_key,
          replaced_by_sha256: novo.sha256,
        } as never)
        .execute();
    }
    await trx
      .updateTable("presales_proposal_provenance")
      .set({
        document_filename: novo.filename,
        document_mime_type: novo.mime_type,
        document_size_bytes: novo.size_bytes ?? null,
        document_sha256: novo.sha256,
        document_storage_key: null,
        document_uploaded_at: null,
      } as never)
      .where("id", "=", atual.id)
      .execute();
  }

  /** Os itens (descrição, quantidade, preço, total, código) coincidem? */
  private async mesmosItens(
    trx: Transaction<Database>,
    proposalId: string,
    proposta: PropostaValidada,
  ): Promise<boolean> {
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
    par: VerifiedPair,
    demandRef: string,
    versaoBruta: string,
    conteudo: Buffer | undefined,
  ): Promise<RespostaDaPorta> {
    const demanda = await this.resolverDemanda(demandRef, par);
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
    const sha = createHash("sha256").update(conteudo).digest("hex");
    if (sha !== registro.document_sha256) {
      // Documento de versão já superada que nunca chegou a subir: aceito e não gravado.
      const superado = await withTenant(this.db, tenant, (trx) =>
        trx
          .selectFrom("presales_proposal_document_history")
          .select("id")
          .where("provenance_id", "=", registro.id)
          .where("document_sha256", "=", sha)
          .where("document_storage_key", "is", null)
          .executeTakeFirst(),
      );
      if (superado) {
        return {
          status: 200,
          corpo: {
            stored: false,
            sha256: sha,
            message: "Documento de um envio anterior ao vigente; nada foi trocado.",
          },
        };
      }
    }
    if (!registro.document_sha256) {
      return erro(422, {
        error: "document_not_declared",
        message: "Esta versão da proposta não declarou documento no POST /proposals.",
      });
    }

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

    this.notificarMudancaDaDemanda(demanda, "document");
    return {
      status: 201,
      corpo: { stored: true, sha256: sha, size_bytes: conteudo.length },
    };
  }

  // ─── F6: o caminho secundário ────────────────────────────────────────────────────────────────
  //
  // ## A decisão de segurança desta fase: sem `demand_ref`, o que resolve a organização
  //
  // Os cinco caminhos anteriores endereçam uma DEMANDA, e é ela que diz de que organização se
  // trata (`resolverDemanda`, acima). Estes três não têm demanda: o pré-vendas está subindo um
  // edital direto e ainda não existe nada dos dois lados. A chave do par resolve o PAR, e o par
  // diz qual INSTALAÇÃO do CRM — mas uma instalação hospeda muitas organizações (521 nesta, no dia
  // em que a fase abriu), e escrever em qualquer uma delas porque a chave é válida seria dar à
  // chave do par um alcance que ela nunca teve.
  //
  // A resposta é: **a organização é declarada por quem chama, e conferida contra as organizações
  // que JÁ EXERCERAM ESTE PAR — as que mandaram ao menos uma demanda por ele.**
  //
  // É a mesma regra que a F3 escreveu para a direção oposta ("só se chama de volta um par que já
  // foi exercido de verdade"), aplicada aqui. Ela é grounded em fato observado, e não numa
  // configuração: a organização que enviou uma demanda para aquela instalação do PreSales já lhe
  // confiou empresa, oportunidade, valor, margem e o edital inteiro. Devolver a ela o direito de
  // receber uma empresa nova é estritamente menos do que ela já deu.
  //
  // **O que NÃO serve de âncora, e por quê.** `integration_settings.enabled` da entrada `presales`
  // parece o lugar óbvio, e não é: a F4 decidiu ao aplicar a D37 que aquele campo **não liga a
  // integração** — o par é declarado no CMSaaS (D01) e a chave chega pela licença (D39) —, ele só
  // libera a tela de Propostas. Usá-lo como consentimento faria a fase contradizer, em código, o
  // que a fase anterior escreveu; e, medido em 27/08, a organização que de fato usa o par nesta
  // instalação não o tem ligado, enquanto seis organizações de e2e o têm.
  //
  // Três consequências, e cada uma é deliberada:
  //
  // 1. **Uma só elegível resolve sozinha.** É o caso de toda instalação real, e pedir um cabeçalho
  //    para escolher entre uma opção seria cerimônia.
  // 2. **Nenhuma elegível é 409, e não 404.** Dizer "não encontrado" faria o outro lado procurar o
  //    defeito no `demand_ref` que ele não mandou; o que aconteceu é que este par nunca carregou
  //    demanda nenhuma, e a mensagem diz isso — junto do que fazer: mandar uma da tela do CRM.
  //    Um par novo, portanto, começa pelo caminho PRINCIPAL, e é a ordem certa: o §6.1 do plano já
  //    diz que o caminho secundário é a exceção, não o fluxo.
  // 3. **Organização declarada e não elegível responde igual a organização inexistente.** Um 403
  //    só para as duas, com a mesma mensagem: distinguir "existe e não habilitou" de "não existe"
  //    devolveria, um id por vez, o mapa das organizações desta instalação.
  //
  // O que NÃO foi feito, e por quê: **não se abriu superfície de leitura nova**. A policy
  // `presales_demands_select_scheduler` é a mesma que a F3 criou na 0075 e que `resolverDemanda`
  // usa acima; `organizations_select_scheduler` é anterior a esta frente inteira. Um
  // `withScheduler` largo aqui é exatamente o que a allowlist de `with-scheduler-allowlist.spec.ts`
  // existe para impedir; este arquivo já está nela desde a F3, e a justificativa lá foi estendida
  // para dizer também o que esta fase lê.

  /**
   * As organizações que já exerceram este par. É esta lista que o `/pair/verify` devolve.
   *
   * Duas colunas de `organizations` e uma de `presales_demands`, e nada mais — o envelope, que
   * carrega o retrato comercial, não é tocado aqui.
   */
  async organizacoesElegiveis(par: VerifiedPair): Promise<Array<{ id: string; name: string }>> {
    return withScheduler(this.db, (trx) =>
      trx
        .selectFrom("presales_demands")
        // CRM-Q3 (a): só as organizações que ESTE par exerceu; demanda antiga (sem par) conta
        // como hoje.
        .where(doParOuLegada(par, "presales_demands.pair_id"))
        .innerJoin("organizations", "organizations.id", "presales_demands.organization_id")
        .select(["organizations.id as id", "organizations.name as name"])
        .distinct()
        .orderBy("organizations.name", "asc")
        .execute(),
    );
  }

  private async resolverOrganizacao(
    par: VerifiedPair,
    declarada: string | undefined,
  ): Promise<{ ok: true; organizationId: string } | { ok: false; resposta: RespostaDaPorta }> {
    const elegiveis = await this.organizacoesElegiveis(par);
    const pedida = (declarada ?? "").trim();

    if (pedida.length > 0) {
      const achada = elegiveis.find((o) => o.id === pedida);
      if (!achada) {
        return {
          ok: false,
          resposta: erro(403, {
            error: "organization_not_enabled",
            message:
              "This organization does not exist in this installation, or has never exchanged a demand through this pair.",
          }),
        };
      }
      return { ok: true, organizationId: achada.id };
    }

    if (elegiveis.length === 0) {
      return {
        ok: false,
        resposta: erro(409, {
          error: "no_organization_enabled",
          message:
            "This pair has never carried a demand; send one from the CRM first so the organization is known.",
        }),
      };
    }
    if (elegiveis.length > 1) {
      return {
        ok: false,
        resposta: erro(409, {
          error: "organization_required",
          message:
            "More than one organization has exchanged demands through this pair; declare which one in the X-Crm-Organization-Id header.",
          details: elegiveis.map((o) => `${o.id} — ${o.name}`),
        }),
      };
    }
    const unica = elegiveis[0];
    if (!unica) {
      return {
        ok: false,
        resposta: erro(409, {
          error: "no_organization_enabled",
          message:
            "This pair has never carried a demand; send one from the CRM first so the organization is known.",
        }),
      };
    }
    return { ok: true, organizationId: unica.id };
  }

  // ─── GET /companies/search ───────────────────────────────────────────────────────────────────

  /**
   * A busca que evita criar a segunda empresa.
   *
   * Três buscas, e a ordem entre elas é a ordem da certeza: CNPJ exato identifica o
   * ESTABELECIMENTO e casa sozinho; a raiz identifica a EMPRESA e casa uma filial com a matriz —
   * também sozinha, mas dizendo que é raiz, porque a pessoa precisa saber que achou a matriz e não
   * a filial que ela procurava; o nome nunca casa sozinho (ADR 0001 §2.9), e o `confidence` existe
   * para ORDENAR a lista que uma pessoa vai olhar.
   *
   * Cada candidata vem com as **oportunidades abertas** dela. É o campo que faz a diferença entre
   * esta busca e uma listagem: quem está subindo um edital de um cliente que já tem oportunidade
   * aberta quase sempre quer VINCULAR a ela, não abrir a segunda — e sem este campo ele não teria
   * como saber que ela existe.
   */
  async buscarEmpresa(
    par: VerifiedPair,
    organizacaoDeclarada: string | undefined,
    query: Record<string, unknown>,
  ): Promise<RespostaDaPorta> {
    const org = await this.resolverOrganizacao(par, organizacaoDeclarada);
    if (!org.ok) return org.resposta;

    const validado = validarBuscaDeEmpresa(query);
    if (!validado.ok) return erro(422, validado.erro);
    const busca = validado.valor;

    const tenant = { organizationId: org.organizationId };
    const cnpj = normalizarCnpj(busca.tax_id);
    const raizPedida = raizDoCnpj(busca.cnpj_root) ?? raizDoCnpj(busca.tax_id);

    return withTenant(this.db, tenant, async (trx) => {
      const selecao = [
        "companies.id as id",
        "companies.name as name",
        "companies.legal_name as legalName",
        "companies.tax_id as taxId",
        "companies.cnpj_root as cnpjRoot",
        "companies.owner_user_id as ownerUserId",
        "users.name as ownerName",
        "users.email as ownerEmail",
      ] as const;

      const base = () =>
        trx
          .selectFrom("companies")
          .leftJoin("users", "users.id", "companies.owner_user_id")
          .select(selecao);

      let tipo: TipoDeCasamento = "none";
      let achadas: Array<{
        id: string;
        name: string;
        legalName: string | null;
        taxId: string | null;
        cnpjRoot: string | null;
        ownerUserId: string | null;
        ownerName: string | null;
        ownerEmail: string | null;
      }> = [];

      // Comparação por DÍGITOS dos dois lados: `companies.tax_id` é gravado como veio (formatado
      // ou não, e as duas formas existem no banco), e comparar texto com texto erraria em metade
      // dos cadastros. O índice não é usado, e a carteira de uma organização cabe nessa varredura.
      if (cnpj && cnpj.length === 14) {
        achadas = await base()
          .where(sql<boolean>`regexp_replace(companies.tax_id, '\\D', '', 'g') = ${cnpj}`)
          .limit(MAXIMO_DE_CANDIDATAS)
          .execute();
        if (achadas.length > 0) tipo = "exact_tax_id";
      }

      if (achadas.length === 0 && raizPedida && raizPedida.length === 8) {
        achadas = await base()
          .where((eb) =>
            eb.or([
              eb("companies.cnpj_root", "=", raizPedida),
              eb(
                sql<string>`substring(regexp_replace(companies.tax_id, '\\D', '', 'g') from 1 for 8)`,
                "=",
                raizPedida,
              ),
            ]),
          )
          .limit(MAXIMO_DE_CANDIDATAS)
          .execute();
        if (achadas.length > 0) tipo = "cnpj_root";
      }

      if (achadas.length === 0 && busca.name) {
        const alvo = busca.name;
        achadas = await base()
          .where((eb) =>
            eb.or([
              eb(
                sql<string>`f_unaccent(companies.name)`,
                "ilike",
                sql<string>`f_unaccent(${"%" + alvo + "%"})`,
              ),
              eb(
                sql<string>`f_unaccent(coalesce(companies.legal_name, ''))`,
                "ilike",
                sql<string>`f_unaccent(${"%" + alvo + "%"})`,
              ),
            ]),
          )
          .orderBy("companies.name", "asc")
          .limit(MAXIMO_DE_CANDIDATAS)
          .execute();
        if (achadas.length > 0) tipo = "name_candidates";
      }

      const ids = achadas.map((c) => c.id);
      const abertas = ids.length
        ? await trx
            .selectFrom("opportunities")
            .leftJoin("stages", "stages.id", "opportunities.stage_id")
            .select([
              "opportunities.id as id",
              "opportunities.company_id as companyId",
              "opportunities.name as name",
              "opportunities.value as value",
              "stages.name as stageName",
            ])
            .where("opportunities.company_id", "in", ids)
            .where("opportunities.status", "=", "aberta")
            .$call(whereOpportunityNotDeleted)
            .orderBy("opportunities.created_at", "desc")
            .execute()
        : [];

      const candidates = achadas.map((c) => ({
        crm_company_id: c.id,
        name: c.name,
        ...(c.legalName ? { legal_name: c.legalName } : {}),
        ...(c.taxId ? { tax_id: c.taxId } : {}),
        // O dono da empresa é o que vai virar o dono da oportunidade (D13), e mostrá-lo aqui é o
        // que permite ao outro lado dizer, antes de criar, se a oportunidade vai nascer com dono
        // ou na fila.
        ...(c.ownerUserId
          ? {
              owner: {
                name: c.ownerName ?? c.ownerEmail ?? "sem nome",
                crm_user_id: c.ownerUserId,
              },
            }
          : {}),
        confidence:
          tipo === "exact_tax_id"
            ? 1
            : tipo === "cnpj_root"
              ? 0.8
              : confiancaDoNome(busca.name ?? "", c.legalName ?? c.name),
        open_opportunities: abertas
          .filter((o) => o.companyId === c.id)
          .map((o) => ({
            crm_opportunity_id: o.id,
            name: o.name,
            stage: o.stageName ?? "",
            value: Number(o.value ?? 0),
          })),
      }));

      candidates.sort((a, b) => b.confidence - a.confidence);

      return {
        status: 200,
        corpo: { match_kind: tipo, candidates },
      };
    });
  }

  // ─── POST /companies ─────────────────────────────────────────────────────────────────────────

  /**
   * A empresa que não existia.
   *
   * ## Por que o CNPJ decide, e a ausência dele não decide nada
   *
   * A idempotência que esta porta já tem é por CHAVE DE MENSAGEM: ela impede que a mesma chamada
   * repetida crie duas empresas. Não impede que **duas chamadas diferentes** com o mesmo CNPJ o
   * façam — e é justamente o que acontece quando duas pessoas sobem o mesmo edital. O CNPJ é a
   * chave natural, e por isso é ele que faz o dedup, aqui, no ato: uma empresa com o mesmo CNPJ
   * (comparado por dígitos dos dois lados) devolve `deduplicated_into`, e nada é criado.
   *
   * A RAIZ **não** deduplica, e a diferença importa: dois CNPJs da mesma raiz são estabelecimentos
   * diferentes da mesma empresa — matriz e filial —, e `companies.cnpj_root` existe exatamente
   * para reconhecê-los como parentes em vez de fundi-los. Deduplicar por raiz apagaria a filial.
   *
   * Sem CNPJ **não há dedup nenhum**, e isso é decisão, não esquecimento. Duas empresas podem
   * legitimamente ter o mesmo nome, e fundi-las por nome é o erro que a busca por nome já recusa
   * cometer sozinha um parágrafo acima. Quem decide isso no CRM é a tela de duplicatas
   * (`DedupService`), com uma pessoa olhando — e é lá que o caso deve chegar.
   *
   * ## O status é sempre 201, e o discriminador é o corpo
   *
   * A spec declara só o 201 neste caminho, e declara `deduplicated_into` "preenchido quando o
   * dedup apontou uma empresa já existente". O contrato, portanto, já deu ao chamador um campo
   * para distinguir criação de reaproveitamento; inventar aqui um 200 que a spec não declara seria
   * mudar o contrato na implementação. (Onde a spec separou os dois status — a criação de demanda
   * da F1 —, a F1 os respeitou, e pagou por não ter respeitado antes.)
   */
  async criarEmpresa(
    par: VerifiedPair,
    organizacaoDeclarada: string | undefined,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const org = await this.resolverOrganizacao(par, organizacaoDeclarada);
    if (!org.ok) return org.resposta;

    const validado = validarCriacaoDeEmpresa(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const empresa = validado.valor;

    const tenant = { organizationId: org.organizationId };
    const hash = hashDoCorpo(corpo);
    const reserva = await withTenant(this.db, tenant, (trx) =>
      reservarIdempotencia(trx, org.organizationId, ESCOPO_EMPRESA, chave, hash),
    );
    const jaRespondida = this.respostaDaReserva(reserva);
    if (jaRespondida) return jaRespondida;

    let resposta: RespostaDaPorta;
    let criadaAgora: string | null = null;
    try {
      resposta = await withTenant(this.db, tenant, async (trx) => {
        const digitos = normalizarCnpj(empresa.tax_id);
        if (digitos && digitos.length === 14) {
          const existente = await trx
            .selectFrom("companies")
            .select(["id"])
            .where(sql<boolean>`regexp_replace(companies.tax_id, '\\D', '', 'g') = ${digitos}`)
            .orderBy("created_at", "asc")
            .executeTakeFirst();
          if (existente) {
            return {
              status: 201,
              corpo: { crm_company_id: existente.id, deduplicated_into: existente.id },
            };
          }
        }

        const inserida = await trx
          .insertInto("companies")
          .values({
            organization_id: org.organizationId,
            name: empresa.name,
            legal_name: empresa.legal_name ?? null,
            tax_id: empresa.tax_id ?? null,
            cnpj_root: raizDoCnpj(empresa.tax_id) ?? null,
            sector: empresa.sector ?? "",
            type: empresa.type,
            // Sem dono, e de propósito: quem cria não tem conta aqui (D34), e escolher um dono
            // arbitrário é exatamente o que a D13 recusa fazer com a oportunidade logo abaixo.
            owner_user_id: null,
            origin: "presales",
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();

        criadaAgora = inserida.id;
        return { status: 201, corpo: { crm_company_id: inserida.id } };
      });
    } catch (err) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, org.organizationId, ESCOPO_EMPRESA, chave),
      );
      throw err;
    }

    // CRM-L11b: o enriquecimento que o CRM faz quando alguém cadastra empresa pelo formulário —
    // o MESMO serviço do "Enriquecer agora" (execução + campos + colunas), FORA da transação do
    // insert. Melhor esforço (`enrichAutomatically` nunca lança): fonte fora do ar não impede a
    // empresa de nascer nem esta resposta de sair; a execução fica registrada como falha.
    if (criadaAgora && empresa.tax_id) {
      await this.enriquecimentoDaEmpresa.enrichAutomatically(tenant, criadaAgora, "criacao");
    }

    await withTenant(this.db, tenant, (trx) =>
      concluirIdempotencia(
        trx,
        org.organizationId,
        ESCOPO_EMPRESA,
        chave,
        resposta.status,
        resposta.corpo,
      ),
    );
    return resposta;
  }

  // ─── POST /opportunities ─────────────────────────────────────────────────────────────────────

  /**
   * A oportunidade do caminho secundário, e a demanda espelho que a liga ao projeto de lá.
   *
   * ## O dono é o da EMPRESA, ou não há dono (D13)
   *
   * Nascer com um dono arbitrário — quem chamou, o primeiro vendedor da lista — distorceria o
   * relatório de quem vende, que é a frase da ADR 0014 §2.10. Sem dono da empresa, a oportunidade
   * nasce sem dono e aparece na fila de oportunidades sem dono, que é a outra metade desta fase:
   * sem a fila, "sem dono" não seria um estado, seria uma oportunidade perdida dentro do banco.
   *
   * ## Por que uma demanda ESPELHO
   *
   * A resposta do contrato declara `demand_ref` — "demanda espelho criada para o projeto que já
   * existe do outro lado" — e ela é o que faz o retorno funcionar. Todo o caminho de volta que a
   * F3, a F4 e a F5 construíram endereça `/demands/{ref}/...`: sem um `demand_ref`, um projeto
   * nascido do caminho secundário nunca mandaria marco, nem retrato, nem proposta, nem prazo. A
   * oportunidade ficaria no funil como um registro que ninguém atualiza — o oposto do que a frente
   * inteira existe para fazer.
   *
   * Ela é marcada `source = 'presales'` e `delivery_status = 'espelho'` porque nada foi entregue
   * daqui: o projeto, a ficha e os documentos já estão do outro lado. Ver a 0077.
   */
  async criarOportunidade(
    // CRM-Q3 (a): o par filtra a elegibilidade de organização e é gravado na demanda espelho.
    par: VerifiedPair,
    organizacaoDeclarada: string | undefined,
    idempotencyKey: string | undefined,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    const chave = (idempotencyKey || "").trim();
    if (chave.length < 8) return this.chaveAusente();

    const org = await this.resolverOrganizacao(par, organizacaoDeclarada);
    if (!org.ok) return org.resposta;

    const validado = validarCriacaoDeOportunidade(corpo);
    if (!validado.ok) return erro(422, validado.erro);
    const pedido = validado.valor;

    const tenant = { organizationId: org.organizationId };
    const hash = hashDoCorpo(corpo);
    const reserva = await withTenant(this.db, tenant, (trx) =>
      reservarIdempotencia(trx, org.organizationId, ESCOPO_OPORTUNIDADE, chave, hash),
    );
    const jaRespondida = this.respostaDaReserva(reserva);
    if (jaRespondida) return jaRespondida;

    let resposta: RespostaDaPorta;
    try {
      resposta = await withTenant(this.db, tenant, async (trx) => {
        const empresa = await trx
          .selectFrom("companies")
          .leftJoin("users", "users.id", "companies.owner_user_id")
          .select([
            "companies.id as id",
            "companies.name as name",
            "companies.legal_name as legalName",
            "companies.tax_id as taxId",
            "companies.cnpj_root as cnpjRoot",
            "companies.sector as sector",
            "companies.type as type",
            "companies.owner_user_id as ownerUserId",
            "users.name as ownerName",
            "users.email as ownerEmail",
            "users.status as ownerStatus",
          ])
          .where("companies.id", "=", pedido.crm_company_id)
          .executeTakeFirst();
        if (!empresa) {
          return erro(404, {
            error: "company_not_found",
            message: "No company with this id exists in the resolved organization.",
          });
        }

        // AUD-CMCRM-004: dono da empresa que não está ativo (inativo, removido, convite pendente)
        // não recebe a oportunidade: ela nasce sem dono e vai para a fila. A empresa não é tocada.
        const donoDaOportunidade = empresa.ownerStatus === "ativo" ? empresa.ownerUserId : null;
        if (empresa.ownerUserId && !donoDaOportunidade) {
          this.logger.warn(
            { motivo: "dono_da_empresa_nao_ativo" },
            "criarOportunidade: oportunidade criada sem dono (fila)",
          );
        }
        const rota = await resolverPipelineEEtapa(trx, "nova_venda");

        // `created_by.crm_user_id` é texto livre no contrato. Mesma regra da tela
        // (`assertUserInOrg`): UUID de usuário existente NESTA organização (o SELECT roda sob
        // RLS; a FK sozinha ignora tenant), sem exigir status ativo. Qualquer outro valor vira
        // nulo, sem derrubar a criação, e o warn não leva o valor.
        const candidatoCrmUserId = pedido.created_by?.crm_user_id;
        const presalesUserId = await resolverUsuarioDoCrm(trx, candidatoCrmUserId);
        if (candidatoCrmUserId && !presalesUserId) {
          this.logger.warn(
            { motivo: "crm_user_id_sem_conta_local" },
            "created_by.crm_user_id ignorado: sem usuário correspondente nesta organização",
          );
        }

        const classificacao = await verticalRecebida(trx, pedido);
        const oportunidade = await trx
          .insertInto("opportunities")
          .values({
            organization_id: org.organizationId,
            // 0174 (contrato §7): liga pelo id ou pelo nome; sem igual, guarda o texto.
            vertical_id: classificacao.verticalId,
            subvertical_id: classificacao.subverticalId,
            vertical: classificacao.texto,
            name: pedido.name,
            company_id: empresa.id,
            pipeline_id: rota.pipelineId,
            stage_id: rota.stageId,
            deal_type: "nova_venda",
            owner_user_id: donoDaOportunidade,
            // `presales_user_id` só quando a pessoa por acaso TAMBÉM é usuária do CRM (D34/ADR
            // 0014 §2.8). Nome sem conta local não vira usuário aqui.
            presales_user_id: presalesUserId,
            origin: pedido.origin,
            value: pedido.value ?? 0,
            currency: pedido.currency,
            expected_close_date: pedido.expected_close_date ?? null,
            last_contact_at: new Date().toISOString(),
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();

        await trx
          .insertInto("opportunity_stage_history")
          .values({
            organization_id: org.organizationId,
            opportunity_id: oportunidade.id,
            from_stage_id: null,
            to_stage_id: rota.stageId,
            // Sem ator: quem criou não tem conta aqui (D34). Pôr um usuário local seria dizer que
            // alguém do CRM moveu a oportunidade — é a mesma regra do `sla_breached` sem `actor`
            // que a F5 escreveu: quando ninguém daqui agiu, o campo fica vazio.
            changed_by_user_id: null,
          })
          .execute();

        await this.trilha.registrarValorInicialNaTransacao(trx, org.organizationId, {
          opportunityId: oportunidade.id,
          valor: pedido.value ?? 0,
          moeda: pedido.currency,
          usuarioId: null,
          stageId: rota.stageId,
        });

        const anterior = await trx
          .selectFrom("presales_demands")
          .select(["sequence"])
          .where("opportunity_id", "=", oportunidade.id)
          .orderBy("sequence", "desc")
          .executeTakeFirst();
        const sequence = (anterior?.sequence ?? 0) + 1;
        const demandRef = `presales-${sequence}-${randomUUID()}`;

        const envelope = {
          demand_ref: demandRef,
          sequence,
          source: "presales",
          company: {
            crm_company_id: empresa.id,
            name: empresa.name,
            ...(empresa.legalName ? { legal_name: empresa.legalName } : {}),
            ...(empresa.taxId ? { tax_id: empresa.taxId } : {}),
            ...(empresa.cnpjRoot ? { cnpj_root: empresa.cnpjRoot } : {}),
            ...(empresa.sector ? { sector: empresa.sector } : {}),
            ...(empresa.type ? { type: empresa.type } : {}),
          },
          opportunity: {
            crm_opportunity_id: oportunidade.id,
            name: pedido.name,
            deal_type: "nova_venda",
            value: pedido.value ?? 0,
            currency: pedido.currency,
            ...(pedido.expected_close_date
              ? { expected_close_date: pedido.expected_close_date }
              : {}),
            origin: pedido.origin,
          },
          presales_project_id: pedido.presales_project_id,
          // Referência externa, e não conta local (D34). É o `ActorRef` do contrato, guardado como
          // veio — o mesmo desenho do `sent_by` do envelope da ida.
          ...(pedido.created_by ? { created_by: pedido.created_by } : {}),
          created_at: new Date().toISOString(),
        };

        const demandaEspelho = await trx
          .insertInto("presales_demands")
          .values({
            organization_id: org.organizationId,
            opportunity_id: oportunidade.id,
            company_id: empresa.id,
            demand_ref: demandRef,
            pair_id: par.pairId ?? null,
            sequence,
            idempotency_key: chave,
            envelope: JSON.stringify(envelope),
            // U-INT-06-cmcrm (QA F2, 08/11/2026, INT-014): esta demanda nasce SEM ficha nenhuma
            // preenchida (o projeto já existe do outro lado) -- ficha vazia fazia a aba PreSales
            // da oportunidade mostrar "(sem título)" para TODA oportunidade criada por aqui,
            // mesmo quando `pedido.name` tem conteúdo. Mesmo fallback já usado por
            // `rascunharFicha` (`presales.service.ts`: `if (!sheet.title) sheet.title =
            // oportunidade.name`) -- usa o nome da oportunidade como título até alguém editar a
            // ficha de verdade.
            sheet: JSON.stringify({ title: pedido.name }),
            objective: null,
            source: "presales",
            delivery_status: "espelho",
            // O projeto já existe e já tem dono do outro lado: a demanda espelho nasce no estado
            // que descreve a verdade, e não em `queued`. Um `queued` faria a tela do vendedor
            // dizer que o pedido está esperando alguém assumir um trabalho que já começou.
            remote_status: "assigned",
            remote_project_id: pedido.presales_project_id,
            ...(pedido.created_by ? { remote_assigned_to: pedido.created_by.name } : {}),
            remote_assigned_at: new Date().toISOString(),
            remote_state_at: new Date().toISOString(),
            sent_by_user_id: null,
            sent_at: new Date().toISOString(),
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();

        // CRM-F3N (decisão do dono, 07/12/2026): o CMPCP criou uma oportunidade aqui, e os
        // administradores da organização são avisados no sino. Um aviso por oportunidade criada:
        // a gravação está na MESMA transação da criação, e a repetição da chamada (mesma chave)
        // é respondida pela reserva de idempotência antes de chegar aqui.
        await this.avisarAdmins(trx, {
          organization_id: org.organizationId,
          kind: "presales_demand",
          title: tituloDaOportunidadeVindaDoPresales(pedido.name, donoDaOportunidade !== null),
          body: null,
          route: donoDaOportunidade
            ? `/app/opportunities/${oportunidade.id}`
            : "/app/opportunities/sem-dono",
          source_table: "presales_demands",
          source_id: demandaEspelho.id,
        });

        return {
          status: 201,
          corpo: {
            crm_opportunity_id: oportunidade.id,
            ...(donoDaOportunidade
              ? {
                  owner: {
                    name: empresa.ownerName ?? empresa.ownerEmail ?? "sem nome",
                    crm_user_id: donoDaOportunidade,
                  },
                }
              : {}),
            unassigned: donoDaOportunidade === null,
            demand_ref: demandRef,
          },
        };
      });
    } catch (err) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, org.organizationId, ESCOPO_OPORTUNIDADE, chave),
      );
      throw err;
    }

    // AUD-CMCRM-005: o 404 `company_not_found` é pré-condição não atendida e não grava nada.
    // Guardá-lo queimava a chave (`opp-<projectId>` é fixa): criada a empresa, o mesmo corpo
    // repetia o 404 e o corpo corrigido dava 409 `idempotency_key_reused`. Libera a reserva,
    // como o 500 já faz, e a retentativa executa de novo. Só este erro: os demais devolvidos
    // depois da reserva em outras rotas têm contrato de replay próprio (ver 03-FLUXOS).
    if (resposta.status === 404) {
      await withTenant(this.db, tenant, (trx) =>
        soltarIdempotencia(trx, org.organizationId, ESCOPO_OPORTUNIDADE, chave),
      );
      return resposta;
    }

    await withTenant(this.db, tenant, (trx) =>
      concluirIdempotencia(
        trx,
        org.organizationId,
        ESCOPO_OPORTUNIDADE,
        chave,
        resposta.status,
        resposta.corpo,
      ),
    );
    return resposta;
  }

  /** As três respostas da reserva que já encerram a chamada, iguais nos três caminhos de escrita. */
  private respostaDaReserva(reserva: {
    tipo: "reservada" | "repetida" | "em_execucao" | "conflito";
    status?: number;
    corpo?: unknown;
  }): RespostaDaPorta | null {
    if (reserva.tipo === "repetida") {
      return { status: reserva.status as number, corpo: reserva.corpo };
    }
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
    return null;
  }
}

/**
 * Rota do aviso de um marco do PreSales. O aceite da proposta pelo cliente (`proposal_accepted`)
 * pede o ganho: `?ganhar=1` faz a oportunidade abrir o diálogo "Ganhar" para o vendedor confirmar.
 * Os demais marcos só abrem a oportunidade. A tabela `notifications` não tem coluna de ação
 * (migration 0031), por isso o pedido viaja na rota.
 */
export function rotaDoAvisoDoMarco(evento: string, opportunityId: string): string {
  const base = `/app/opportunities/${opportunityId}`;
  return evento === "proposal_accepted" ? `${base}?ganhar=1` : base;
}
