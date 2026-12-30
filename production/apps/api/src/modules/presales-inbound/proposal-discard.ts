import { propostaSemPreco } from "../proposals/proposal-price.js";
import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import {
  buildLatestProposalSummary,
  buildPresalesProposalSummary,
} from "../proposals/proposal-summary.js";
import type { ValueTrailService } from "../value-trail/value-trail.service.js";
import type { DetailsDoEvento } from "./inbound-contract.js";

/**
 * CRM-DISC (dono, 07/12/2026, "Avisar o CRM") — `proposal_discarded`: o PreSales descartou um
 * RASCUNHO de proposta que já tinha entregue. O CRM não apaga nada: grava
 * `proposals.presales_discarded_at` e acerta quem lê o "vigente" (resumo e valor da oportunidade;
 * o BOM aprovado e a inteligência de conta leem a marca na própria consulta).
 *
 * Proposta, itens, proveniência, trilha de valor e auditoria ficam intactas; a mudança de valor
 * entra na trilha como qualquer outra.
 */

/** Estados do PreSales em que a proposta já chegou ao cliente: descarte é só de rascunho (409). */
export const STATUS_JA_ENVIADOS: ReadonlySet<string> = new Set(["sent", "accepted", "expired"]);

export interface VersaoDescartavel {
  proposalId: string;
  opportunityId: string;
  presalesStatus: string;
  proposalType: string | null;
  presalesProposalId: string;
  version: number;
  jaDescartada: boolean;
}

/** Procura a versão pela chave do contrato (demanda + id do PreSales + versão). `null` = não existe aqui. */
export async function localizarVersaoDescartavel(
  trx: Transaction<Database>,
  demandId: string,
  details: DetailsDoEvento | undefined,
): Promise<VersaoDescartavel | null> {
  const presalesProposalId = details?.presales_proposal_id;
  const version = details?.version;
  if (typeof presalesProposalId !== "string" || typeof version !== "number") return null;
  const linha = await trx
    .selectFrom("presales_proposal_provenance as ppp")
    .innerJoin("proposals", "proposals.id", "ppp.proposal_id")
    .select([
      "proposals.id as proposalId",
      "proposals.opportunity_id as opportunityId",
      "proposals.presales_discarded_at as descartadaEm",
      "ppp.presales_status as presalesStatus",
      "ppp.proposal_type as proposalType",
    ])
    .where("ppp.demand_id", "=", demandId)
    .where("ppp.presales_proposal_id", "=", presalesProposalId)
    .where("ppp.presales_version", "=", version)
    .executeTakeFirst();
  if (!linha) return null;
  return {
    proposalId: linha.proposalId,
    opportunityId: linha.opportunityId,
    presalesStatus: linha.presalesStatus,
    proposalType: linha.proposalType,
    presalesProposalId,
    version,
    jaDescartada: linha.descartadaEm !== null,
  };
}

interface Vigente {
  id: string;
  version: number;
  status: string;
  currency: string;
  total: number;
  origin: string;
  presalesStatus: string | null;
  presalesVersion: number | null;
  proposalType: string | null;
  itens: number;
  /** Já escreveu na trilha de valor (inclusive aprovação interna, antes do R2-07). */
  decidiu: boolean;
}

function resumoDe(p: Vigente): string {
  if (p.origin !== "presales") {
    return buildLatestProposalSummary(p.version, p.status, p.currency, p.total);
  }
  // CRM-FINAL2 D1: o resumo da proposta do Pre-Sales diz a versão DO PRE-SALES.
  return buildPresalesProposalSummary(
    p.presalesVersion ?? p.version,
    p.status,
    p.currency,
    p.total,
    p.proposalType,
    propostaSemPreco(p.proposalType, p.total, p.itens),
  );
}

/**
 * Marca a versão e reajusta o "vigente". `valeComoValor` é o mesmo critério de `registrarProposta`
 * (estado que já é compromisso de preço + tipo que carrega preço), injetado para existir num lugar só.
 */
export async function descartarVersao(
  trx: Transaction<Database>,
  trilha: ValueTrailService,
  entrada: {
    organizationId: string;
    /** CRM-L10: nulo = descarte da proposta LOCAL (nasceu no CRM, sem demanda do Pre-Sales). */
    demandId: string | null;
    alvo: VersaoDescartavel;
    valeComoValor: (presalesStatus: string) => boolean;
  },
): Promise<void> {
  const { alvo } = entrada;
  // Piloto cloudflare (15/12/2026): descartes simultâneos de versões da MESMA oportunidade liam o
  // mesmo retrato do vigente e cada um recalculava resumo e valor sem ver o outro. A trava da
  // linha da oportunidade serializa os descartes; o segundo lê o retrato já com o primeiro.
  await trx
    .selectFrom("opportunities")
    .select("id")
    .where("id", "=", alvo.opportunityId)
    .forUpdate()
    .execute();
  // Foto do vigente ANTES da marca: o que a oportunidade mostra hoje.
  const linhas = await trx
    .selectFrom("proposals")
    .leftJoin("presales_proposal_provenance as ppp", "ppp.proposal_id", "proposals.id")
    .select([
      "proposals.id as id",
      "proposals.version as version",
      "proposals.status as status",
      "proposals.currency as currency",
      "proposals.total_value as total",
      "proposals.origin as origin",
      "ppp.presales_status as presalesStatus",
      "ppp.presales_version as presalesVersion",
      "ppp.proposal_type as proposalType",
      sql<number>`(select count(*)::int from proposal_items i where i.proposal_id = proposals.id)`.as(
        "itens",
      ),
      sql<boolean>`exists (select 1 from opportunity_value_trail t where t.proposal_id = proposals.id)`.as(
        "decidiu",
      ),
    ])
    .where("proposals.opportunity_id", "=", alvo.opportunityId)
    .where("proposals.archived_at", "is", null)
    .where("proposals.presales_discarded_at", "is", null)
    .orderBy("proposals.created_at", "desc")
    .orderBy("proposals.version", "desc")
    .execute();
  const vigentes: Vigente[] = linhas.map((l) => ({ ...l, total: Number(l.total) }));

  await trx
    .updateTable("proposals")
    .set({ presales_discarded_at: new Date().toISOString() })
    .where("id", "=", alvo.proposalId)
    .execute();

  // CRM-L5: os itens do rascunho do vendedor que "viraram Proposta vN" por ESTA versão voltam a
  // rascunho. Só os dela: itens promovidos por outra versão (anterior ou posterior) não mudam.
  await trx
    .updateTable("opportunity_products")
    .set({ promoted_proposal_id: null, promoted_at: null } as never)
    .where("promoted_proposal_id", "=", alvo.proposalId)
    .execute();

  const restantes = vigentes.filter((p) => p.id !== alvo.proposalId);

  // Resumo: só muda quando a descartada era a que ele mostrava (a mais recente).
  if (vigentes[0]?.id === alvo.proposalId) {
    await trx
      .updateTable("opportunities")
      .set({ latest_proposal_summary: restantes[0] ? resumoDe(restantes[0]) : null })
      .where("id", "=", alvo.opportunityId)
      .execute();
  }

  // Valor: só volta quando a descartada era quem o decidia; vira a anterior que valia, pela trilha.
  const valiam = vigentes.filter(
    (p) =>
      p.origin === "presales" &&
      p.presalesStatus !== null &&
      !propostaSemPreco(p.proposalType, p.total, p.itens) &&
      (p.decidiu || entrada.valeComoValor(p.presalesStatus)),
  );
  const anterior = valiam[0]?.id === alvo.proposalId ? valiam[1] : undefined;
  if (anterior) {
    await trilha.registrarNaTransacao(trx, entrada.organizationId, {
      opportunityId: alvo.opportunityId,
      novoValor: anterior.total,
      moeda: anterior.currency,
      origem: "proposal",
      demandId: entrada.demandId,
      proposalId: anterior.id,
      nota: `proposta ${alvo.presalesProposalId} v${alvo.version} descartada no CMPCP; vigente volta a ser a v${anterior.version}`,
    });
  }
}
