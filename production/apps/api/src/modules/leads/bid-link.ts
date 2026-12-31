import { ConflictException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { registrarCertame, type Database } from "db";
import { naCarteira, quemE } from "../radar/radar-scope.js";
import { guardarEComparar, travarAnos } from "../radar/semelhantes.js";

type Tx = Transaction<Database>;

export interface LicitacaoInformada {
  orgao: string;
  cnpj?: string | null;
  processo?: string | null;
  numero?: string | null;
  ano: number;
  objeto?: string | null;
  valor?: number | null;
  prazo?: string | null;
  /** Certames parecidos que a pessoa conferiu e declarou serem OUTRAS licitações. */
  distinctFrom?: string[];
}

export interface Candidato {
  leadId: string;
  bidId: string;
  orgao: string;
  processo: string | null;
  numero: string | null;
  ano: number;
  responsavel: string | null;
}

/** Certames que têm lead e impedem um segundo. Só o que identifica; o lead de outra carteira não sai. */
async function comLead(
  trx: Tx,
  bidId: string,
  leadId: string,
): Promise<{ mesmo: Candidato[]; parecidos: Candidato[] }> {
  const r = await sql<Candidato & { mesmo: boolean }>`
    select b.id as "bidId", b.agency_name as orgao, b.process as processo, b.number as numero, b.year as ano,
           bl.lead_id as "leadId", u.name as responsavel, (b.id = ${bidId}::uuid) as mesmo
      from bids b
      join bid_leads bl on bl.bid_id = b.id and bl.lot_id is null and bl.lead_id <> ${leadId}
      join leads l on l.id = bl.lead_id
      left join users u on u.id = l.owner_user_id
     where b.merged_into is null and (b.id = ${bidId}::uuid or exists (
       select 1 from bid_doubts d where d.state <> 'diferente'
          and ${bidId}::uuid in (d.bid_id, d.other_bid_id) and b.id in (d.bid_id, d.other_bid_id)))`.execute(
    trx,
  );
  return { mesmo: r.rows.filter((c) => c.mesmo), parecidos: r.rows.filter((c) => !c.mesmo) };
}

const semMarca = ({ bidId, orgao, processo, numero, ano, responsavel }: Candidato) => ({
  bidId,
  orgao,
  processo,
  numero,
  ano,
  responsavel,
});

async function naMinhaCarteira(
  trx: Tx,
  organizationId: string,
  actorUserId: string,
  bidIds: string[],
): Promise<string[]> {
  const quem = await quemE(trx, { organizationId, actorUserId });
  const dono = sql`coalesce(o.owner_user_id, l.owner_user_id)`;
  const { rows } = await sql<{ id: string }>`
    select distinct bl.bid_id as id from bid_leads bl
      join leads l on l.id = bl.lead_id
      left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null
     where bl.bid_id in (${sql.join(bidIds)})
       and not ${naCarteira(quem, dono)}`.execute(trx);
  const alheios = new Set(rows.map((r) => r.id));
  return bidIds.filter((id) => !alheios.has(id));
}

/**
 * Lead criado à mão que é uma licitação entra pela mesma porta das fontes. Havendo lead do mesmo
 * certame, ou um parecido ainda não resolvido, recusa: não cria o segundo nem junta calado.
 * Roda na transação de quem cria o lead, que cai junto na recusa.
 */
export async function vincularLeadAoCertame(
  trx: Tx,
  organizationId: string,
  actorUserId: string | null,
  leadId: string,
  dados: LicitacaoInformada,
): Promise<string> {
  const jaVinculado = await trx
    .selectFrom("bid_leads")
    .select("bid_id")
    .where("lead_id", "=", leadId)
    .executeTakeFirst();
  if (jaVinculado)
    throw new ConflictException({
      code: "BID_LEAD_ALREADY_LINKED",
      message: "Este lead já está ligado a uma licitação.",
    });
  if (!dados.processo?.trim() && !dados.numero?.trim())
    throw new ConflictException({
      code: "BID_IDENTITY",
      message: "Informe o número do edital ou do processo.",
    });
  await travarAnos(trx, organizationId, dados.ano);
  const certame = await registrarCertame(trx, organizationId, {
    orgao: dados.orgao,
    cnpjDoOrgao: dados.cnpj || null,
    processo: dados.processo || null,
    numero: dados.numero || null,
    ano: dados.ano,
    fonte: "manual",
    referencia: leadId,
  });
  if (certame.novo) {
    const lead = await trx
      .selectFrom("leads")
      .select("message")
      .where("id", "=", leadId)
      .executeTakeFirst();
    await guardarEComparar(trx, organizationId, certame.bidId, {
      orgao: dados.orgao,
      cnpj: dados.cnpj,
      processo: dados.processo,
      numero: dados.numero,
      ano: dados.ano,
      valor: dados.valor,
      prazo: dados.prazo,
      objeto: dados.objeto || lead?.message || null,
    });
  }
  // Só declara "é outra" quem alcança o lead parecido; o de outra carteira fica para o gestor.
  const outras =
    dados.distinctFrom?.length && actorUserId
      ? await naMinhaCarteira(trx, organizationId, actorUserId, dados.distinctFrom)
      : [];
  if (outras.length) {
    await trx
      .updateTable("bid_doubts")
      .set({ state: "diferente", decided_by: actorUserId, decided_at: new Date().toISOString() })
      .where("state", "=", "pendente")
      .where((eb) =>
        eb.or([
          eb.and([eb("bid_id", "=", certame.bidId), eb("other_bid_id", "in", outras)]),
          eb.and([eb("other_bid_id", "=", certame.bidId), eb("bid_id", "in", outras)]),
        ]),
      )
      .execute();
  }
  const { mesmo, parecidos } = await comLead(trx, certame.bidId, leadId);
  if (mesmo.length) {
    // O link só vai para quem alcança o lead; para os demais fica o nome de quem cuida.
    const alcanca = actorUserId
      ? await naMinhaCarteira(
          trx,
          organizationId,
          actorUserId,
          mesmo.map((c) => c.bidId),
        )
      : [];
    throw new ConflictException({
      code: "BID_HAS_LEAD",
      message: "Já existe um lead desta licitação. Abra o lead existente em vez de criar outro.",
      candidates: mesmo.map((c) => ({
        ...semMarca(c),
        ...(alcanca.includes(c.bidId) ? { leadId: c.leadId } : {}),
      })),
    });
  }
  if (parecidos.length)
    throw new ConflictException({
      code: "BID_SIMILAR",
      message:
        outras.length < (dados.distinctFrom?.length ?? 0)
          ? "Pode ser a mesma licitação de um lead de outra carteira. Peça ao gestor para decidir."
          : "Pode ser a mesma licitação de um lead que já existe. Confira antes de criar.",
      candidates: parecidos.map(semMarca),
    });
  await trx
    .insertInto("bid_leads")
    .values({ organization_id: organizationId, bid_id: certame.bidId, lead_id: leadId })
    .execute();
  return certame.bidId;
}
