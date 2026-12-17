import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withScheduler, withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { VerifiedCmpexPair } from "./cmpex-pair-key-verifier.service.js";
import {
  CONTRATO_RESPOSTA_ADITIVO,
  hashDoCorpoDeAditivo,
  validarEventoDeAditivo,
  type EventoDeAditivo,
} from "./cmpex-addendum-contract.js";
import { CMPEX_INTEGRATION_KEY } from "./cmpex-config.js";

/**
 * CMPEX F7, K1-CRM-B — o que a porta `external/cmpex/v1` faz. Toda escrita e toda leitura passam por
 * `withTenant` da organização resolvida; a única leitura entre organizações é a descoberta de QUAIS
 * organizações ligaram o par (uma coluna de `organizations` e o predicado sobre `config`).
 */

export interface RespostaDaPorta {
  status: number;
  corpo: unknown;
}

function erro(status: number, error: string, message: string, details?: string[]): RespostaDaPorta {
  return { status, corpo: details ? { error, message, details } : { error, message } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_MAXIMO = 200;

/** Mesmo mapa do gatilho 0161: `organizations.country` é o NOME do país; o contrato leva ISO-2. */
export function paisIso(country: string | null | undefined): string | null {
  const c = (country ?? "").trim();
  if (/^[A-Za-z]{2}$/.test(c)) return c.toUpperCase();
  return ["brasil", "brazil"].includes(c.toLowerCase()) ? "BR" : null;
}

interface LinhaDoLivro {
  id: string;
  event_id: string;
  event_type: string;
  addendum_ref: string;
  revision: number;
  origin_opportunity_id: string;
  addendum_opportunity_id: string | null;
  signed_amount_delta: string;
  currency: string;
  payload_sha256: string;
}

@Injectable()
export class CmpexInboundService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  // ─── organização ──────────────────────────────────────────────────────────────────────────────

  /**
   * As organizações que LIGARAM o par e apontam para ESTE par (`config.pairId`). Ligar é o
   * consentimento: quem não ligou não é alcançável. Só `id` e `name` saem daqui; o segredo da
   * linha nunca é selecionado.
   */
  async organizacoesElegiveis(
    par: VerifiedCmpexPair,
  ): Promise<Array<{ id: string; name: string }>> {
    return withScheduler(this.db, (trx) =>
      trx
        .selectFrom("integration_settings as s")
        .innerJoin("organizations as o", "o.id", "s.organization_id")
        .select(["o.id as id", "o.name as name"])
        .where("s.integration_key", "=", CMPEX_INTEGRATION_KEY)
        .where("s.enabled", "=", true)
        .where(sql<boolean>`s.config ->> 'pairId' = ${par.pairId}`)
        .orderBy("o.name", "asc")
        .execute(),
    );
  }

  async resolverOrganizacao(
    par: VerifiedCmpexPair,
    declarada: string | undefined,
  ): Promise<{ ok: true; organizationId: string } | { ok: false; resposta: RespostaDaPorta }> {
    const elegiveis = await this.organizacoesElegiveis(par);
    const pedida = (declarada ?? "").trim();
    // Um 403 só para "não existe", "não ligou" e "é de outro par": distinguir devolveria, um id por
    // vez, o mapa das organizações desta instalação.
    const recusa = {
      ok: false as const,
      resposta: erro(
        403,
        "organization_not_enabled",
        "This organization does not exist in this installation, or is not paired with this key.",
      ),
    };
    if (pedida.length > 0) {
      const achada = elegiveis.find((o) => o.id === pedida);
      return achada ? { ok: true, organizationId: achada.id } : recusa;
    }
    if (elegiveis.length === 0) return recusa;
    const unica = elegiveis[0];
    if (elegiveis.length === 1 && unica) return { ok: true, organizationId: unica.id };
    return {
      ok: false,
      resposta: erro(
        409,
        "organization_required",
        "More than one organization is paired with this key; declare which one in the X-Crm-Organization-Id header.",
        elegiveis.map((o) => `${o.id} — ${o.name}`),
      ),
    };
  }

  // ─── leitura: outbox com cursor ───────────────────────────────────────────────────────────────

  /**
   * `GET /outbox?after=<seq>&limit=`: o replay dos MESMOS bytes congelados, em ordem de `seq`.
   * `payload_base64` é a fonte; `payload` é a mesma coisa já lida, por conveniência.
   */
  async lerOutbox(
    organizationId: string,
    query: Record<string, unknown>,
  ): Promise<RespostaDaPorta> {
    const afterTxt = query.after === undefined ? "0" : String(query.after);
    const limitTxt = query.limit === undefined ? "100" : String(query.limit);
    if (!/^\d{1,18}$/.test(afterTxt))
      return erro(400, "invalid_cursor", "after deve ser o seq numérico do último evento já lido.");
    if (!/^\d{1,4}$/.test(limitTxt) || Number(limitTxt) < 1)
      return erro(400, "invalid_limit", `limit deve estar entre 1 e ${LIMITE_MAXIMO}.`);
    const limit = Math.min(Number(limitTxt), LIMITE_MAXIMO);

    const linhas = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("cmpex_outbox")
        .select([
          "seq",
          "event_id",
          "opportunity_id",
          "revision",
          "event_type",
          "state",
          "payload_bytes",
          "payload_sha256",
        ])
        .where(sql<boolean>`seq > ${afterTxt}::bigint`)
        .orderBy("seq", "asc")
        .limit(limit)
        .execute(),
    );
    const itens = linhas.map((l) => {
      const bytes = l.payload_bytes as unknown as Buffer;
      return {
        seq: String(l.seq),
        event_id: l.event_id,
        opportunity_id: l.opportunity_id,
        revision: l.revision,
        event_type: l.event_type,
        delivery_state: l.state,
        payload_sha256: l.payload_sha256,
        payload_base64: bytes.toString("base64"),
        payload: JSON.parse(bytes.toString("utf8")) as unknown,
      };
    });
    return {
      status: 200,
      corpo: {
        items: itens,
        next_after: itens.length > 0 ? itens[itens.length - 1]!.seq : afterTxt,
      },
    };
  }

  // ─── leitura: retrato da oportunidade ─────────────────────────────────────────────────────────

  /**
   * `GET /opportunities/{id}`: o retrato MÍNIMO e a revisão vigente. Lista branca de colunas, nunca
   * `select *`: `risks`, `probability`, `next_action`, custo/margem, contatos e o conteúdo de
   * `audit_log` ficam FORA (CRM04, saída minimizada). Id de outra organização = 404.
   */
  async retrato(organizationId: string, opportunityId: string): Promise<RespostaDaPorta> {
    if (!UUID.test(opportunityId)) return erro(404, "not_found", "Opportunity not found.");
    const resultado = await withTenant(this.db, { organizationId }, async (trx) => {
      const o = await trx
        .selectFrom("opportunities as o")
        .innerJoin("stages as st", "st.id", "o.stage_id")
        .innerJoin("companies as c", "c.id", "o.company_id")
        .select([
          "o.id",
          "o.status",
          "o.kind",
          "o.value",
          "o.currency",
          "o.owner_user_id",
          "o.company_id",
          "o.deleted_at",
          "o.origin_opportunity_id",
          "st.id as stage_id",
          "st.name as stage_name",
          "st.type as stage_type",
          "c.tax_id as tax_id",
        ])
        .where("o.id", "=", opportunityId)
        .executeTakeFirst();
      if (!o) return null;
      const rev = await trx
        .selectFrom("cmpex_opportunity_revisions")
        .select("last_revision")
        .where("opportunity_id", "=", opportunityId)
        .executeTakeFirst();
      const projetos = await trx
        .selectFrom("opportunity_cmpex_projects")
        .select(["desdobramento", "cmpex_project_ref"])
        .where("opportunity_id", "=", opportunityId)
        .orderBy("linked_at", "asc")
        .execute();
      const org = await trx
        .selectFrom("organizations")
        .select(["slug", "country"])
        .executeTakeFirst();
      return { o, rev, projetos, org };
    });
    if (!resultado) return erro(404, "not_found", "Opportunity not found.");
    const { o, rev, projetos, org } = resultado;
    const tax = o.tax_id?.trim();
    return {
      status: 200,
      corpo: {
        oportunidade: o.id,
        organizacao: org?.slug ?? null,
        revisao: rev ? String(rev.last_revision) : null,
        tipo: o.kind,
        situacao: o.deleted_at ? "arquivada" : o.status,
        cliente: o.company_id,
        ...(tax ? { documento: tax } : {}),
        ...(paisIso(org?.country) ? { pais: paisIso(org?.country) } : {}),
        moeda: o.currency,
        valor: o.value,
        dono: o.owner_user_id,
        etapa: o.stage_id,
        etapa_nome: o.stage_name,
        etapa_tipo: o.stage_type,
        oportunidade_origem: o.origin_opportunity_id,
        projetos: projetos.map((p) => ({
          desdobramento: p.desdobramento,
          projeto: p.cmpex_project_ref,
        })),
      },
    };
  }

  // ─── escrita: vínculo 1:N com projetos do CMPEX ───────────────────────────────────────────────

  async vincularProjeto(
    organizationId: string,
    par: VerifiedCmpexPair,
    opportunityId: string,
    desdobramentoBruto: string,
    corpo: unknown,
  ): Promise<RespostaDaPorta> {
    if (!UUID.test(opportunityId)) return erro(404, "not_found", "Opportunity not found.");
    const desdobramento = (desdobramentoBruto ?? "").trim();
    if (desdobramento.length === 0 || desdobramento.length > 120) {
      return erro(400, "invalid_desdobramento", "desdobramento deve ter de 1 a 120 caracteres.");
    }
    const c =
      corpo && typeof corpo === "object" && !Array.isArray(corpo)
        ? (corpo as Record<string, unknown>)
        : {};
    const ref = typeof c.cmpex_project_ref === "string" ? c.cmpex_project_ref.trim() : "";
    if (ref.length === 0 || ref.length > 200) {
      return erro(400, "invalid_project_ref", "cmpex_project_ref deve ter de 1 a 200 caracteres.");
    }

    return withTenant(this.db, { organizationId }, async (trx) => {
      const o = await trx
        .selectFrom("opportunities")
        .select(["id", "status", "kind", "deleted_at"])
        .where("id", "=", opportunityId)
        .executeTakeFirst();
      if (!o) return erro(404, "not_found", "Opportunity not found.");

      const existente = await trx
        .selectFrom("opportunity_cmpex_projects")
        .select(["cmpex_project_ref"])
        .where("opportunity_id", "=", opportunityId)
        .where("desdobramento", "=", desdobramento)
        .executeTakeFirst();
      if (existente) {
        return existente.cmpex_project_ref === ref
          ? {
              status: 200,
              corpo: { oportunidade: opportunityId, desdobramento, projeto: ref, replayed: true },
            }
          : erro(
              409,
              "desdobramento_already_linked",
              "This desdobramento is already linked to another project; the approved link prevents re-creation.",
            );
      }
      if (o.kind !== "standard" || o.status !== "ganha" || o.deleted_at) {
        return erro(409, "opportunity_not_won", "Only a won sale can be linked to CMPEX projects.");
      }
      const emUso = await trx
        .selectFrom("opportunity_cmpex_projects")
        .select("id")
        .where("cmpex_project_ref", "=", ref)
        .executeTakeFirst();
      if (emUso)
        return erro(
          409,
          "project_ref_in_use",
          "This project is already linked to another desdobramento.",
        );

      const inserida = await trx
        .insertInto("opportunity_cmpex_projects")
        .values({
          organization_id: organizationId,
          opportunity_id: opportunityId,
          desdobramento,
          cmpex_project_ref: ref,
          pair_id: par.pairId,
        })
        .onConflict((oc) => oc.doNothing())
        .returning("id")
        .executeTakeFirst();
      if (!inserida)
        return erro(
          409,
          "link_conflict",
          "A concurrent request linked this desdobramento first; repeat to read the result.",
        );
      return {
        status: 201,
        corpo: { oportunidade: opportunityId, desdobramento, projeto: ref, replayed: false },
      };
    });
  }

  // ─── escrita: aditivo ─────────────────────────────────────────────────────────────────────────

  async receberAditivo(
    organizationId: string,
    corpo: unknown,
    idempotencyKey: string | undefined,
  ): Promise<RespostaDaPorta> {
    const validacao = validarEventoDeAditivo(corpo);
    if (!validacao.ok) {
      return erro(
        422,
        "invalid_event",
        "The event does not satisfy cmpex-commercial-change.v1.",
        validacao.erros,
      );
    }
    const ev = validacao.evento;
    if ((idempotencyKey ?? "").trim().toLowerCase() !== ev.eventId) {
      return erro(
        400,
        "idempotency_key_mismatch",
        "Idempotency-Key deve ser igual ao event_id do corpo.",
      );
    }
    const hash = hashDoCorpoDeAditivo(corpo);

    return withTenant(this.db, { organizationId }, async (trx) => {
      const porEvento = await this.livro(trx).where("event_id", "=", ev.eventId).executeTakeFirst();
      if (porEvento) {
        return porEvento.payload_sha256 === hash
          ? this.resposta(trx, porEvento, true)
          : erro(
              409,
              "event_content_conflict",
              "This event_id was already received with different content.",
            );
      }
      const porRevisao = await this.livro(trx)
        .where("addendum_ref", "=", ev.addendumRef)
        .where("revision", "=", ev.revision)
        .executeTakeFirst();
      if (porRevisao) {
        return erro(
          409,
          "revision_content_conflict",
          "This addendum revision was already received under another event_id.",
        );
      }

      // A origem: sob RLS, id de outra organização simplesmente não existe aqui.
      const origem = await trx
        .selectFrom("opportunities")
        .select([
          "id",
          "name",
          "status",
          "kind",
          "company_id",
          "pipeline_id",
          "stage_id",
          "owner_user_id",
          "deleted_at",
        ])
        .where("id", "=", ev.originOpportunityId)
        .executeTakeFirst();
      if (!origem || origem.kind !== "standard" || origem.deleted_at) {
        return erro(
          404,
          "origin_not_found",
          "The origin opportunity does not exist in this organization.",
        );
      }
      if (origem.status !== "ganha") {
        return erro(409, "origin_not_won", "An addendum can only follow a won sale.");
      }

      const anteriores = await this.livro(trx)
        .where("addendum_ref", "=", ev.addendumRef)
        .orderBy("revision", "asc")
        .execute();
      if (anteriores.length === 0 && ev.eventType !== "addendum.client_accepted") {
        return erro(
          409,
          "out_of_order",
          "addendum.adjusted arrived before addendum.client_accepted; reconcile and resend in order.",
        );
      }
      if (anteriores.length > 0) {
        const primeira = anteriores[0]!;
        if (primeira.origin_opportunity_id !== origem.id) {
          return erro(409, "origin_mismatch", "This addendum_ref is already tied to another sale.");
        }
        if (ev.eventType === "addendum.client_accepted") {
          return erro(
            409,
            "already_accepted",
            "This addendum was already accepted; send addendum.adjusted for later changes.",
          );
        }
        if (ev.revision < anteriores[anteriores.length - 1]!.revision) {
          return erro(
            409,
            "out_of_order",
            "A later revision of this addendum was already received; reconcile and resend in order.",
          );
        }
        if (primeira.currency !== ev.currency) {
          return erro(
            409,
            "currency_mismatch",
            "The adjustment must use the currency of the accepted addendum.",
          );
        }
      }

      let addendumOpportunityId: string | null = anteriores[0]?.addendum_opportunity_id ?? null;
      // Só delta POSITIVO vira oportunidade ganha. Zero ou negativo é registro auxiliar: uma ganha
      // de valor 0 inflaria `negocios_ganhos` e puxaria o ticket médio para baixo (R5; R6 l.31).
      if (ev.eventType === "addendum.client_accepted" && Number(ev.signedAmountDelta) > 0) {
        addendumOpportunityId = await this.criarOportunidadeDeAditivo(
          trx,
          organizationId,
          origem,
          ev,
        );
      }

      const nova = await trx
        .insertInto("opportunity_addendum_ledger")
        .values({
          organization_id: organizationId,
          event_id: ev.eventId,
          event_type: ev.eventType,
          addendum_ref: ev.addendumRef,
          revision: ev.revision,
          origin_opportunity_id: origem.id,
          addendum_opportunity_id: addendumOpportunityId,
          signed_amount_delta: ev.signedAmountDelta,
          currency: ev.currency,
          contract_ref: ev.contractRef,
          payload_sha256: hash,
          occurred_at: ev.occurredAt.toISOString(),
        })
        .returning([
          "id",
          "event_id",
          "event_type",
          "addendum_ref",
          "revision",
          "origin_opportunity_id",
          "addendum_opportunity_id",
          "signed_amount_delta",
          "currency",
          "payload_sha256",
        ])
        .executeTakeFirstOrThrow();
      return this.resposta(trx, nova as unknown as LinhaDoLivro, false);
    });
  }

  private livro(trx: Transaction<Database>) {
    return trx
      .selectFrom("opportunity_addendum_ledger")
      .select([
        "id",
        "event_id",
        "event_type",
        "addendum_ref",
        "revision",
        "origin_opportunity_id",
        "addendum_opportunity_id",
        "signed_amount_delta",
        "currency",
        "payload_sha256",
      ]);
  }

  private async resposta(
    trx: Transaction<Database>,
    linha: LinhaDoLivro,
    replayed: boolean,
  ): Promise<RespostaDaPorta> {
    const saldo = await trx
      .selectFrom("opportunity_addendum_ledger")
      .select(sql<string>`coalesce(sum(signed_amount_delta), 0)::text`.as("saldo"))
      .where("addendum_ref", "=", linha.addendum_ref)
      .where("revision", "<=", linha.revision)
      .executeTakeFirstOrThrow();
    return {
      status: replayed ? 200 : 201,
      corpo: {
        contract_version: CONTRATO_RESPOSTA_ADITIVO,
        received_event_id: linha.event_id,
        crm_addendum_opportunity_id: linha.addendum_opportunity_id,
        crm_origin_opportunity_id: linha.origin_opportunity_id,
        stage: linha.addendum_opportunity_id ? "ganha" : null,
        registered_as: linha.addendum_opportunity_id ? "opportunity" : "auxiliary_record",
        signed_amount_delta: linha.signed_amount_delta,
        net_signed_amount_delta: saldo.saldo,
        currency: linha.currency,
        replayed,
      },
    };
  }

  private async criarOportunidadeDeAditivo(
    trx: Transaction<Database>,
    organizationId: string,
    origem: {
      id: string;
      name: string;
      company_id: string;
      pipeline_id: string;
      stage_id: string;
      owner_user_id: string | null;
    },
    ev: EventoDeAditivo,
  ): Promise<string> {
    // A etapa `ganha` do MESMO funil da venda de origem (a própria etapa dela, se for `ganha`).
    const etapas = await trx
      .selectFrom("stages")
      .select(["id", "type", "stage_order"])
      .where("pipeline_id", "=", origem.pipeline_id)
      .where("type", "=", "ganha")
      .where("is_active", "=", true)
      .orderBy("stage_order", "asc")
      .execute();
    const etapa = etapas.find((e) => e.id === origem.stage_id) ?? etapas[0];
    if (!etapa) throw new Error("funil sem etapa ganha ativa");

    const criada = await trx
      .insertInto("opportunities")
      .values({
        organization_id: organizationId,
        name: `Aditivo ${ev.addendumRef} — ${origem.name}`.slice(0, 200),
        company_id: origem.company_id,
        pipeline_id: origem.pipeline_id,
        stage_id: etapa.id,
        deal_type: "expansao",
        owner_user_id: origem.owner_user_id,
        origin: "integracao",
        status: "ganha",
        value: ev.signedAmountDelta,
        currency: ev.currency,
        expected_close_date: ev.occurredAt.toISOString().slice(0, 10),
        last_contact_at: new Date().toISOString(),
        kind: "addendum",
        origin_opportunity_id: origem.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("opportunity_stage_history")
      .values({
        organization_id: organizationId,
        opportunity_id: criada.id,
        from_stage_id: null,
        to_stage_id: etapa.id,
        changed_by_user_id: null,
      })
      .execute();
    return criada.id;
  }
}
