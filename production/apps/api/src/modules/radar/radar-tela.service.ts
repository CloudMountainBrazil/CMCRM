import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext, oportunidadeDireta } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { vincularLeadAoCertame, type LicitacaoInformada } from "../leads/bid-link.js";
import { LeadsService } from "../leads/leads.service.js";
import { ValueTrailService } from "../value-trail/value-trail.service.js";
import { propostaLiberada } from "../value-trail/value-lock.js";
import { NOMES } from "./estaduais/catalogo.js";
import type { Aviso, FonteId } from "./fonte.js";
import {
  DATAS_DO_EDITAL,
  mudancasDoEdital,
  sincronizarLembretes,
  situacaoDoCertame,
  type Estado,
  type TipoDeData,
} from "./lembretes.js";
import { ehGestor, naCarteira, quemE, type Quem } from "./radar-scope.js";
import type { Aderencia } from "./qualification.js";
import { eligible } from "./radar.service.js";

type Tx = Transaction<Database>;

export const GRUPOS = ["decidir", "lead", "radar", "arquivo", "mudancas", "todas"] as const;
export type Grupo = (typeof GRUPOS)[number];
const POR_PAGINA = 20;

interface Linha {
  id: string;
  bidId: string;
  ano: number;
  sequence: number;
  ciencia: number;
  notice: Aviso;
  evidence: Aderencia;
  classification: string;
  decision: string | null;
  checkedAt: Date;
  changedAt: Date;
  leadId: string | null;
  leadStatus: string | null;
  companyId: string | null;
  companyName: string | null;
  opportunityId: string | null;
  responsavelId: string | null;
  responsavel: string | null;
  duvida: boolean;
  fontes: { fonte: string; referencia: string; dadosDe: string }[];
  total?: string;
}

/** Um certame por linha: a publicação mais recente, o lead dele e quem cuida hoje. */
const certames = sql`
  select r.id, r.bid_id as "bidId", b.year as ano, r.sequence, r.acknowledged_sequence as ciencia, r.notice, r.evidence,
         r.classification, r.decision, r.checked_at as "checkedAt", r.changed_at as "changedAt",
         l.id as "leadId", l.status as "leadStatus", cv.id as "companyId", cv.name as "companyName",
         o.id as "opportunityId", resp.id as "responsavelId", resp.name as responsavel,
         exists (select 1 from bid_doubts d
                   join bids x on x.id = case when d.bid_id = b.id then d.other_bid_id else d.bid_id end
                  where d.state = 'pendente' and b.id in (d.bid_id, d.other_bid_id) and x.merged_into is null) as duvida,
         (select jsonb_agg(jsonb_build_object('fonte', g.source, 'referencia', g.external_ref,
                   'dadosDe', coalesce(e.checked_at, g.created_at)) order by g.created_at)
            from bid_origins g left join radar_entries e on e.bid_id = g.bid_id and e.control = g.external_ref
           where g.bid_id = b.id) as fontes
    from (select distinct on (bid_id) * from radar_entries order by bid_id, changed_at desc, id) r
    join bids b on b.id = r.bid_id and b.merged_into is null
    left join bid_leads bl on bl.bid_id = b.id and bl.lot_id is null
    left join leads l on l.id = bl.lead_id and l.anonymized_at is null
    left join opportunities o on o.id = l.converted_opportunity_id and o.deleted_at is null
    left join companies cv on cv.id = coalesce(o.company_id, l.converted_company_id)
    left join lateral (select (array_agg(k.owner_user_id))[1] as owner from companies k
                        where k.archived_at is null and b.agency_tax_key is not null
                          and regexp_replace(k.tax_id, '[^0-9]', '', 'g') = b.agency_tax_key
                       having count(*) = 1) co on true
    left join users resp on resp.id = coalesce(o.owner_user_id, l.owner_user_id, co.owner, r.owner_id)`;

/** Quem vê: o responsável de hoje, ou quem cuida de um lote separado. */
function visivel(q: Quem): RawBuilder<boolean> {
  const doCertame = naCarteira(q, sql`c."responsavelId"`);
  const doLote = naCarteira(q, sql`ld.owner_user_id`);
  return sql<boolean>`(${doCertame} or exists (
    select 1 from bid_leads sl join leads ld on ld.id = sl.lead_id
     where sl.bid_id = c."bidId" and sl.lot_id is not null and ${doLote}))`;
}

const porGrupo: Record<Grupo, RawBuilder<boolean>> = {
  decidir: sql<boolean>`(c."leadId" is null and c.decision is null and (c.classification in ('lead','revisao') or c.duvida))`,
  lead: sql<boolean>`c."leadId" is not null`,
  radar: sql<boolean>`(c."leadId" is null and c.decision is null and c.classification = 'radar' and not c.duvida)`,
  arquivo: sql<boolean>`(c."leadId" is null and (c.decision = 'recusar' or (c.classification = 'arquivo' and not c.duvida)))`,
  mudancas: sql<boolean>`(c.sequence > c.ciencia and c."leadId" is not null)`,
  todas: sql<boolean>`true`,
};

function resumo(l: Linha) {
  const n = l.notice;
  return {
    id: l.id,
    bidId: l.bidId,
    sequence: l.sequence,
    objeto: n.objeto,
    orgao: n.orgao,
    cnpj: n.cnpj,
    processo: n.processo,
    numero: n.numero,
    ano: l.ano,
    uf: n.uf,
    situacao: n.situacao,
    prazoProposta: n.encerramento,
    abertura: n.abertura,
    sessao: n.sessao,
    orcamento: n.orcamento,
    link: n.link,
    aderencia: {
      score: l.evidence.score,
      // O aviso gravado na coleta some quando o par é decidido.
      motivos: l.duvida
        ? l.evidence.reasons
        : l.evidence.reasons.filter((m) => !m.startsWith("Pode ser a mesma licitação")),
      valorAderente: l.evidence.adherentBudget,
    },
    grupo: l.leadId ? "lead" : l.decision === "recusar" ? "arquivo" : l.classification,
    decisao: l.decision,
    leadId: l.leadId,
    leadStatus: l.leadStatus,
    empresaId: l.companyId,
    empresa: l.companyName,
    oportunidadeId: l.opportunityId,
    responsavel: l.responsavel,
    temDuvida: l.duvida,
    mudou: Boolean(l.leadId) && l.sequence > l.ciencia,
    fontes: (l.fontes ?? []).map((f) => {
      const c = NOMES[f.fonte as FonteId];
      return { ...f, atribuicao: c?.atribuicao ?? null, licenca: c?.licenca ?? null };
    }),
    conferidoEm: l.checkedAt,
  };
}

@Injectable()
export class RadarTelaService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(ValueTrailService) private readonly trilha: ValueTrailService,
  ) {}

  async list(c: TenantContext, grupo: Grupo, q: string, page: number) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const like = `%${q.replace(/([%_\\])/g, "\\$1")}%`;
      const busca = q
        ? sql<boolean>`(f_unaccent(c.notice->>'objeto') ilike f_unaccent(${like}) or f_unaccent(c.notice->>'orgao') ilike f_unaccent(${like}) or c.notice->>'numero' ilike ${like} or c.notice->>'processo' ilike ${like})`
        : sql<boolean>`true`;
      const rows = (
        await sql<Linha>`select c.*, count(*) over() as total from (${certames}) c
          where ${visivel(quem)} and ${porGrupo[grupo]} and ${busca}
          order by c."changedAt" desc, c.id limit ${POR_PAGINA} offset ${page * POR_PAGINA}`.execute(
          trx,
        )
      ).rows;
      const contagem = (
        await sql<Record<Grupo, string>>`select
            count(*) filter (where ${porGrupo.decidir}) as decidir,
            count(*) filter (where ${porGrupo.lead}) as lead,
            count(*) filter (where ${porGrupo.radar}) as radar,
            count(*) filter (where ${porGrupo.arquivo}) as arquivo,
            count(*) filter (where ${porGrupo.mudancas}) as mudancas,
            count(*) as todas
          from (${certames}) c where ${visivel(quem)}`.execute(trx)
      ).rows[0]!;
      return {
        itens: rows.map(resumo),
        total: Number(rows[0]?.total ?? 0),
        porPagina: POR_PAGINA,
        contagem: Object.fromEntries(GRUPOS.map((g) => [g, Number(contagem[g])])) as Record<
          Grupo,
          number
        >,
        podeSeparar: ehGestor(quem),
      };
    });
  }

  /** O certame da publicação, só se quem pede o alcança hoje. Fora da carteira responde 404. */
  private async alcancar(trx: Tx, quem: Quem, entryId: string): Promise<Linha> {
    const row = (
      await sql<Linha>`select c.* from (${certames}) c
        where c."bidId" = (select bid_id from radar_entries where id = ${entryId}) and ${visivel(quem)}`.execute(
        trx,
      )
    ).rows[0];
    if (!row) throw new NotFoundException("licitação não encontrada");
    return row;
  }

  /** Trava o certame (mesma fila da coleta) e relê, para duas decisões não passarem juntas. */
  private async travar(trx: Tx, c: TenantContext, quem: Quem, entryId: string, sequence: number) {
    const antes = await this.alcancar(trx, quem, entryId);
    await sql`select bid_lock(${c.organizationId}, ${antes.ano})`.execute(trx);
    const row = await this.alcancar(trx, quem, entryId);
    if (row.sequence !== sequence)
      throw new ConflictException({
        code: "BID_STALE",
        message: "O edital mudou. Recarregue antes de decidir.",
        candidates: [],
      });
    return row;
  }

  async detail(c: TenantContext, entryId: string) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const l = await this.alcancar(trx, quem, entryId);
      const versoes = (
        await sql<{ sequence: number; notice: Aviso; createdAt: Date }>`
          select sequence, notice, created_at as "createdAt" from radar_versions where entry_id = ${l.id} order by sequence`.execute(
          trx,
        )
      ).rows;
      const vista = versoes.find((v) => v.sequence === l.ciencia) ?? versoes[0];
      const separados = (
        await sql<{
          item: string;
          leadId: string;
          responsavel: string | null;
          motivo: string;
          meu: boolean;
        }>`
          select t.lot as item, sl.lead_id as "leadId", u.name as responsavel, sl.separation_reason as motivo,
                 ${naCarteira(quem, sql`ld.owner_user_id`)} as meu
            from bid_leads sl join bid_lots t on t.id = sl.lot_id join leads ld on ld.id = sl.lead_id
            left join users u on u.id = ld.owner_user_id
           where sl.bid_id = ${l.bidId}`.execute(trx)
      ).rows;
      const valores = await trx
        .selectFrom("bid_lot_values")
        .select(["item", "value"])
        .where("bid_id", "=", l.bidId)
        .execute();
      const pdfs = (
        await sql<{ numero: number; documentId: string }>`
          select p.file_no as numero, p.document_id as "documentId" from radar_pdf_imports p
            join documents d on d.id = p.document_id and d.archived_at is null
           where p.entry_id = ${l.id} and p.sequence = ${l.sequence}`.execute(trx)
      ).rows;
      const lembretes = await trx
        .selectFrom("bid_reminders")
        .leftJoin("users", "users.id", "bid_reminders.updated_by")
        .select([
          "kind",
          "due_at as data",
          "manual",
          "state as estado",
          "users.name as ajustadaPor",
          "bid_reminders.updated_at as ajustadaEm",
        ])
        .where("bid_id", "=", l.bidId)
        .execute();
      const previsao = l.opportunityId
        ? (
            await sql<{ data: string | null; manual: boolean }>`
              select to_char(o.expected_close_date, 'YYYY-MM-DD') as data,
                     (o.expected_close_date is not null and
                       (coalesce(f.manual, true) or f.derived is distinct from o.expected_close_date)) as manual
                from opportunities o left join bid_forecasts f on f.opportunity_id = o.id
               where o.id = ${l.opportunityId}`.execute(trx)
          ).rows[0]
        : undefined;
      return {
        ...resumo(l),
        propostaLiberada: l.opportunityId ? await propostaLiberada(trx, l.opportunityId) : null,
        itens: l.notice.itens.map((i) => {
          const s = separados.find((x) => x.item === String(i.numero));
          const v = valores.find((x) => x.item === i.numero);
          return {
            numero: i.numero,
            descricao: i.descricao,
            orcamento: i.orcamento,
            atende: l.evidence.applicable.find((a) => a.numero === i.numero)?.termo ?? null,
            valorConvertido: v ? Number(v.value) : null,
            // Lote de outra carteira: diz que foi separado e para quem, sem o lead.
            separado: s
              ? {
                  responsavel: s.responsavel,
                  motivo: s.meu ? s.motivo : null,
                  leadId: s.meu ? s.leadId : null,
                }
              : null,
          };
        }),
        arquivos: l.notice.arquivos.map((a) => ({
          numero: a.numero,
          nome: a.nome,
          url: a.url,
          data: a.data,
          documentoId: pdfs.find((p) => p.numero === a.numero)?.documentId ?? null,
        })),
        lembretes,
        previsao: previsao ?? null,
        fuso: l.notice.fuso,
        mudancas: l.sequence > l.ciencia && vista ? mudancasDoEdital(vista.notice, l.notice) : [],
        versoes: versoes.map((v) => ({ sequence: v.sequence, em: v.createdAt })),
        podeSeparar: ehGestor(quem),
      };
    });
  }

  /** Aceitar cria o lead do certame (ou devolve o que já existe); recusar arquiva. */
  async decide(c: TenantContext, entryId: string, sequence: number, accept: boolean) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const l = await this.travar(trx, c, quem, entryId, sequence);
      if (l.leadId) {
        if (!accept)
          throw new ConflictException({
            code: "BID_HAS_LEAD",
            message: "Esta licitação já tem lead. Descarte o lead.",
            candidates: [],
          });
        return { leadId: l.leadId, criado: false };
      }
      const decisao = {
        decision: accept ? ("aceitar" as const) : ("recusar" as const),
        decided_by: quem.userId,
        decided_at: new Date().toISOString(),
      };
      if (!accept) {
        await trx
          .updateTable("radar_entries")
          .set({ ...decisao, classification: "arquivo" })
          .where("bid_id", "=", l.bidId)
          .execute();
        return { leadId: null, criado: false };
      }
      const direta = await oportunidadeDireta(trx, l.bidId);
      if (direta)
        throw new ConflictException(
          direta === "mesmo"
            ? {
                code: "BID_HAS_OPPORTUNITY",
                message: "Esta licitação já está registrada numa oportunidade. Não abra um lead.",
                candidates: [],
              }
            : {
                code: "BID_SIMILAR",
                message:
                  "Pode ser a mesma compra de uma oportunidade em andamento. Resolva o par antes.",
                candidates: [],
              },
        );
      const owner = (await eligible(trx, l.responsavelId)) ?? (await eligible(trx, quem.userId));
      if (!owner)
        throw new ConflictException({
          code: "BID_NO_OWNER",
          message: "Não há responsável com permissão de venda.",
          candidates: [],
        });
      const lead = await this.criarLead(trx, c, l.notice, owner);
      try {
        await trx
          .insertInto("bid_leads")
          .values({ organization_id: c.organizationId, bid_id: l.bidId, lead_id: lead })
          .execute();
      } catch (err) {
        if ((err as { code?: string }).code !== "23505") throw err;
        throw new ConflictException({
          code: "BID_SIMILAR",
          message: "Pode ser a mesma licitação de um lead que já existe. Resolva o par antes.",
          candidates: [],
        });
      }
      await trx
        .updateTable("radar_entries")
        .set({ ...decisao, classification: "lead" })
        .where("bid_id", "=", l.bidId)
        .execute();
      return { leadId: lead, criado: true };
    });
  }

  private async criarLead(trx: Tx, c: TenantContext, n: Aviso, owner: string, sufixo = "") {
    const lead = await this.leads.createInTransaction(trx, c, {
      origin: "licitacao",
      ownerUserId: owner,
      contactName: n.orgao,
      channelHandle: n.referencia,
      message: [n.objeto + sufixo, n.link].join("\n"),
    });
    return lead.id;
  }

  /** Leitura não é ciência: a pessoa confirma que viu a versão atual. */
  async acknowledge(c: TenantContext, entryId: string, sequence: number) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const l = await this.travar(trx, c, quem, entryId, sequence);
      await trx
        .updateTable("radar_entries")
        .set({
          acknowledged_sequence: sequence,
          acknowledged_by: quem.userId,
          acknowledged_at: new Date().toISOString(),
        })
        .where("id", "=", l.id)
        .execute();
      return { ok: true };
    });
  }

  /** Data ajustada à mão fica; sem data, volta a valer a da fonte. */
  async setDate(
    c: TenantContext,
    entryId: string,
    sequence: number,
    kind: TipoDeData,
    data: string | null,
  ) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      const l = await this.travar(trx, c, quem, entryId, sequence);
      const salvo = await trx
        .selectFrom("bid_reminders")
        .select("id")
        .where("bid_id", "=", l.bidId)
        .where("kind", "=", kind)
        .executeTakeFirst();
      const due = data ?? l.notice[DATAS_DO_EDITAL[kind].campo];
      const valores = {
        manual: data !== null,
        updated_by: quem.userId,
        updated_at: new Date().toISOString(),
        notified_days: null,
        state: (due ? (await situacaoDoCertame(trx, l.bidId)).estado : "cancelado") as Estado,
        ...(due ? { due_at: due } : {}),
      };
      if (salvo)
        await trx.updateTable("bid_reminders").set(valores).where("id", "=", salvo.id).execute();
      else if (due)
        await trx
          .insertInto("bid_reminders")
          .values({
            organization_id: c.organizationId,
            bid_id: l.bidId,
            kind,
            ...valores,
            due_at: due,
          })
          .execute();
      await sincronizarLembretes(trx, c.organizationId, l.bidId);
      return { ok: true };
    });
  }

  /**
   * Só o gestor separa um lote, com justificativa. A previsão não soma duas vezes: o valor do lote
   * sai da oportunidade de origem na mesma transação.
   */
  async separate(
    c: TenantContext,
    entryId: string,
    d: {
      sequence: number;
      item: number;
      reason: string;
      ownerId: string;
      originValue?: number;
      /** Id da proposta liberada que o gestor confirma não incluir o lote. */
      proposalWithoutLot?: string;
    },
  ) {
    return withTenant(this.db, c, async (trx) => {
      const quem = await quemE(trx, c);
      if (!ehGestor(quem)) throw new ForbiddenException("Só o gestor separa um lote.");
      const l = await this.travar(trx, c, quem, entryId, d.sequence);
      const item = l.notice.itens.find((i) => i.numero === d.item);
      if (!item) throw new BadRequestException("lote inexistente neste edital");
      if (!l.leadId)
        throw new ConflictException({
          code: "BID_NO_LEAD",
          message: "Crie o lead da licitação antes de separar um lote.",
          candidates: [],
        });
      if (!(await eligible(trx, d.ownerId)))
        throw new BadRequestException("responsável sem permissão de venda");
      const ja = await trx
        .selectFrom("bid_lots")
        .innerJoin("bid_leads", "bid_leads.lot_id", "bid_lots.id")
        .select("bid_lots.id")
        .where("bid_lots.bid_id", "=", l.bidId)
        .where("bid_lots.lot", "=", String(d.item))
        .executeTakeFirst();
      if (ja)
        throw new ConflictException({
          code: "BID_LOT_SEPARATED",
          message: "Este lote já foi separado.",
          candidates: [],
        });
      if (l.opportunityId)
        await this.retirarDaOrigem(
          trx,
          c.organizationId,
          quem.userId,
          l.bidId,
          l.opportunityId,
          d.item,
          d,
        );
      const lot = await trx
        .insertInto("bid_lots")
        .values({
          organization_id: c.organizationId,
          bid_id: l.bidId,
          lot: String(d.item),
          title: item.descricao.slice(0, 500),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const lead = await this.criarLead(
        trx,
        c,
        l.notice,
        d.ownerId,
        ` — lote ${d.item}: ${item.descricao}`,
      );
      await trx
        .insertInto("bid_leads")
        .values({
          organization_id: c.organizationId,
          bid_id: l.bidId,
          lot_id: lot.id,
          lead_id: lead,
          separation_reason: d.reason,
          separated_by: quem.userId,
        })
        .execute();
      return { leadId: lead };
    });
  }

  private async retirarDaOrigem(
    trx: Tx,
    org: string,
    usuarioId: string,
    bidId: string,
    opportunityId: string,
    item: number,
    { originValue, proposalWithoutLot }: { originValue?: number; proposalWithoutLot?: string },
  ) {
    const opp = await trx
      .selectFrom("opportunities")
      .select("value")
      .where("id", "=", opportunityId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const doLote = await trx
      .selectFrom("bid_lot_values")
      .select("value")
      .where("bid_id", "=", bidId)
      .where("item", "=", item)
      .executeTakeFirst();
    // Com proposta liberada o valor é o dela. O lote só sai depois de uma proposta nova sem ele:
    // senão o valor ficaria na origem e voltaria a contar no lead do lote.
    const proposta = await propostaLiberada(trx, opportunityId);
    const travado = proposta !== null;
    if (proposta && !proposta.menorQueAnterior)
      throw new ConflictException({
        code: "BID_LOT_IN_PROPOSAL",
        message: `A proposta liberada v${proposta.versao} dá o valor desta oportunidade. Para separar o lote, o CMPCP precisa liberar antes uma proposta nova sem ele, de valor menor.`,
        candidates: [],
      });
    if (proposta && proposalWithoutLot !== proposta.id)
      throw new ConflictException({
        code: "BID_LOT_CONFIRM",
        message: `Confirme que a proposta liberada v${proposta.versao} não inclui este lote.${
          proposta.jaJustificou.length
            ? ` Atenção: ela já justificou a separação do lote ${proposta.jaJustificou.join(", ")}.`
            : ""
        }`,
        candidates: [],
      });
    const atual = Number(opp.value ?? 0);
    const novo = doLote ? Math.max(0, atual - Number(doLote.value)) : originValue;
    if (!travado && (novo === undefined || novo > atual))
      throw new ConflictException({
        code: "BID_ORIGIN_VALUE",
        message:
          "A oportunidade de origem já soma este lote. Informe o novo valor dela, sem o lote.",
        candidates: [],
      });
    if (!travado && novo !== undefined)
      await this.trilha.registrarNaTransacao(trx, org, {
        opportunityId,
        novoValor: novo,
        origem: "vendedor",
        usuarioId,
      });
    if (doLote)
      await trx
        .deleteFrom("bid_lot_values")
        .where("bid_id", "=", bidId)
        .where("item", "=", item)
        .execute();
  }

  /** Lead que já existe e é uma licitação: ligar ao certame, sem criar outro. */
  async link(c: TenantContext, email: string, leadId: string, dados: LicitacaoInformada) {
    await this.leads.findById(c, email, leadId);
    return withTenant(this.db, c, async (trx) => ({
      bidId: await vincularLeadAoCertame(
        trx,
        c.organizationId,
        c.actorUserId ?? null,
        leadId,
        dados,
      ),
    }));
  }
}
