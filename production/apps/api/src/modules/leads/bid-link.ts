import { ConflictException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { oportunidadesDiretas, registrarCertame, type Database } from "db";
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
  /** Nulo quando o certame está direto numa oportunidade, sem lead. */
  leadId: string | null;
  bidId: string;
  orgao: string;
  processo: string | null;
  numero: string | null;
  ano: number;
  responsavel: string | null;
  /** Está direto numa oportunidade: não há lead a abrir. */
  naOportunidade: boolean;
}

/** Quem já ocupa cada certame: o lead, ou a oportunidade registrada sem lead. */
const ocupantes = sql`
  select bl.bid_id, bl.lead_id, coalesce(o.owner_user_id, l.owner_user_id) as dono
    from bid_leads bl
    join leads l on l.id = bl.lead_id
    left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null
   where bl.lot_id is null
  union all
  select b.id, null::uuid, o.owner_user_id
    from bids b
    cross join lateral (select z.opportunity_id from (${oportunidadesDiretas(sql`b.id`)}) z limit 1) v
    join opportunities o on o.id = v.opportunity_id`;

/** Certames que têm lead ou oportunidade e impedem um segundo. Só o que identifica; o lead de outra carteira não sai. */
async function comLead(
  trx: Tx,
  bidId: string,
  leadId: string,
): Promise<{ mesmo: Candidato[]; parecidos: Candidato[] }> {
  // Quem cuida HOJE: o dono da oportunidade, na falta o do lead (o mesmo do recorte de carteira).
  const r = await sql<Candidato & { mesmo: boolean }>`
    select b.id as "bidId", b.agency_name as orgao, b.process as processo, b.number as numero, b.year as ano,
           x.lead_id as "leadId", u.name as responsavel, (b.id = ${bidId}::uuid) as mesmo,
           (x.lead_id is null) as "naOportunidade"
      from bids b
      join (${ocupantes}) x on x.bid_id = b.id and x.lead_id is distinct from ${leadId}::uuid
      left join users u on u.id = x.dono
     where b.merged_into is null and (b.id = ${bidId}::uuid or exists (
       select 1 from bid_doubts d where d.state <> 'diferente'
          and ${bidId}::uuid in (d.bid_id, d.other_bid_id) and b.id in (d.bid_id, d.other_bid_id)))`.execute(
    trx,
  );
  return { mesmo: r.rows.filter((c) => c.mesmo), parecidos: r.rows.filter((c) => !c.mesmo) };
}

const semMarca = ({
  bidId,
  orgao,
  processo,
  numero,
  ano,
  responsavel,
  naOportunidade,
}: Candidato) => ({
  naOportunidade,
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
  const dono = sql`x.dono`;
  const { rows } = await sql<{ id: string }>`
    select distinct x.bid_id as id from (${ocupantes}) x
     where x.bid_id in (${sql.join(bidIds)})
       and not ${naCarteira(quem, dono)}`.execute(trx);
  const alheios = new Set(rows.map((r) => r.id));
  return bidIds.filter((id) => !alheios.has(id));
}

/** Dos leads citados, os que quem pediu alcança. Por lead: o lote de outro dono não esconde o principal. */
async function leadsQueAlcanca(
  trx: Tx,
  organizationId: string,
  actorUserId: string,
  leadIds: string[],
): Promise<string[]> {
  const quem = await quemE(trx, { organizationId, actorUserId });
  const dono = sql`coalesce(o.owner_user_id, l.owner_user_id)`;
  const { rows } = await sql<{ id: string }>`
    select l.id from leads l
      left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null
     where l.id in (${sql.join(leadIds)}) and ${naCarteira(quem, dono)}`.execute(trx);
  return rows.map((r) => r.id);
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
    const comId = mesmo.some((c) => c.leadId);
    const alcanca =
      actorUserId && comId
        ? await leadsQueAlcanca(
            trx,
            organizationId,
            actorUserId,
            mesmo.flatMap((c) => (c.leadId ? [c.leadId] : [])),
          )
        : [];
    const responsavel = mesmo[0]!.responsavel;
    if (!comId)
      throw new ConflictException({
        code: "BID_HAS_OPPORTUNITY",
        message: `Esta licitação já está registrada numa oportunidade de ${responsavel ?? "outra pessoa"}. Trabalhe nela em vez de criar um lead.`,
        candidates: mesmo.map(semMarca),
      });
    throw new ConflictException({
      code: "BID_HAS_LEAD",
      message: alcanca.length
        ? "Já existe um lead desta licitação. Abra o lead existente em vez de criar outro."
        : `Já existe um lead desta licitação, fora da sua carteira. Fale com ${responsavel ?? "o gestor"} antes de criar outro.`,
      candidates: mesmo.map((c) => ({
        ...semMarca(c),
        ...(c.leadId && alcanca.includes(c.leadId) ? { leadId: c.leadId } : {}),
      })),
    });
  }
  if (parecidos.length)
    throw new ConflictException({
      code: "BID_SIMILAR",
      message:
        outras.length < (dados.distinctFrom?.length ?? 0)
          ? "Pode ser a mesma licitação de um lead de outra carteira. Peça ao gestor para decidir."
          : parecidos.every((c) => c.naOportunidade)
            ? "Pode ser a mesma licitação de uma oportunidade em andamento. Confira antes de criar."
            : "Pode ser a mesma licitação de um lead que já existe. Confira antes de criar.",
      candidates: parecidos.map(semMarca),
    });
  await trx
    .insertInto("bid_leads")
    .values({ organization_id: organizationId, bid_id: certame.bidId, lead_id: leadId })
    .execute();
  return certame.bidId;
}
